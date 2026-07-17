import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const MODES = new Set(["plan", "copy", "verify"]);

function digest(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function parseArguments(args) {
  const options = {};
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  for (let index = 0; index < normalizedArgs.length; index += 2) {
    const name = normalizedArgs[index];
    const value = normalizedArgs[index + 1];
    if (!name?.startsWith("--") || value === undefined || options[name]) {
      throw new Error("预演参数不合法");
    }
    options[name] = value;
  }

  if (!MODES.has(options["--mode"])) {
    throw new Error("不支持的预演模式");
  }

  return {
    mode: options["--mode"],
    reportDirectory: options["--report-dir"],
    sourceRoot: options["--source-root"],
    targetRoot: options["--target-root"],
  };
}

function resolveContainedPath(root, value, errorMessage) {
  if (!value || value.includes("://")) {
    throw new Error(errorMessage);
  }

  const path = resolve(root, value);
  const pathRelativeToRoot = relative(root, path);
  if (
    pathRelativeToRoot === ".." ||
    pathRelativeToRoot.startsWith(`..${sep}`)
  ) {
    throw new Error(errorMessage);
  }

  return path;
}

async function assertDirectory(path, message) {
  let details;
  try {
    details = await lstat(path);
  } catch {
    throw new Error(message);
  }
  if (details.isSymbolicLink()) {
    throw new Error("不允许符号链接");
  }
  if (!details.isDirectory()) {
    throw new Error(message);
  }
}

async function ensureSafeDirectory(root, directory) {
  await mkdir(root, { mode: 0o700, recursive: true });
  await assertDirectory(root, "预演报告目录不安全");

  const segments = relative(root, directory).split(sep).filter(Boolean);
  let current = root;
  for (const segment of segments) {
    current = resolve(current, segment);
    await mkdir(current, { mode: 0o700, recursive: true });
    await assertDirectory(current, "预演报告目录不安全");
  }
}

async function listObjects(root) {
  await assertDirectory(root, "预演源目录不安全");
  const objects = [];

  const walk = async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error("不允许符号链接");
      }
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!entry.isFile()) {
        throw new Error("对象不是普通文件");
      }

      const details = await stat(path);
      objects.push({
        key: relative(root, path).split(sep).join("/"),
        path,
        sizeBytes: details.size,
      });
    }
  };

  await walk(root);
  return objects.sort((left, right) => left.key.localeCompare(right.key));
}

async function writeTarget(root, key, contents) {
  const target = resolve(root, ...key.split("/"));
  const pathRelativeToRoot = relative(root, target);
  if (
    pathRelativeToRoot === ".." ||
    pathRelativeToRoot.startsWith(`..${sep}`)
  ) {
    throw new Error("对象键不安全");
  }

  await ensureSafeDirectory(root, dirname(target));
  try {
    const details = await lstat(target);
    if (details.isSymbolicLink()) {
      throw new Error("不允许符号链接");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "不允许符号链接") {
      throw error;
    }
  }
  await writeFile(target, contents, { mode: 0o600 });
}

function manifest(objects) {
  return `${objects
    .map(({ key, sizeBytes }) => JSON.stringify({ key, sizeBytes }))
    .join("\n")}\n`;
}

async function verifyObjects(source, target) {
  if (source.length !== target.length) {
    throw new Error("对象数量不一致");
  }

  const targetByKey = new Map(target.map((object) => [object.key, object]));
  for (const sourceObject of source) {
    const targetObject = targetByKey.get(sourceObject.key);
    if (!targetObject) {
      throw new Error("对象缺失");
    }
    if (targetObject.sizeBytes !== sourceObject.sizeBytes) {
      throw new Error("对象大小不一致");
    }

    const [sourceContents, targetContents] = await Promise.all([
      readFile(sourceObject.path),
      readFile(targetObject.path),
    ]);
    if (digest(sourceContents) !== digest(targetContents)) {
      throw new Error("对象摘要不一致");
    }
  }
}

export async function runCli(args, environment = process.env) {
  const options = parseArguments(args);
  const configuredRoot = environment.COS_REHEARSAL_ROOT?.trim();
  if (!configuredRoot) {
    throw new Error("缺少 COS_REHEARSAL_ROOT");
  }

  const root = resolve(configuredRoot);
  const sourceRoot = resolveContainedPath(root, options.sourceRoot, "预演源目录不安全");
  const reportDirectory = resolveContainedPath(
    root,
    options.reportDirectory,
    "预演报告目录不安全",
  );
  const targetRoot = options.targetRoot
    ? resolveContainedPath(root, options.targetRoot, "预演目标目录不安全")
    : undefined;

  if (options.mode !== "plan" && !targetRoot) {
    throw new Error("缺少预演目标目录");
  }

  const source = await listObjects(sourceRoot);
  if (!source.length) {
    throw new Error("预演源目录为空");
  }

  await ensureSafeDirectory(root, reportDirectory);
  await writeFile(resolve(reportDirectory, "manifest.jsonl"), manifest(source), {
    mode: 0o600,
  });

  let copied = 0;
  let unchanged = 0;
  if (options.mode === "copy") {
    const target = await listObjects(targetRoot);
    const targetByKey = new Map(target.map((object) => [object.key, object]));
    for (const sourceObject of source) {
      const existing = targetByKey.get(sourceObject.key);
      if (existing?.sizeBytes === sourceObject.sizeBytes) {
        unchanged += 1;
        continue;
      }
      await writeTarget(targetRoot, sourceObject.key, await readFile(sourceObject.path));
      copied += 1;
    }
  }

  if (options.mode === "verify") {
    await verifyObjects(source, await listObjects(targetRoot));
  }

  const summary = {
    copied,
    mode: options.mode,
    objectCount: source.length,
    totalBytes: source.reduce((sum, object) => sum + object.sizeBytes, 0),
    unchanged,
  };
  await writeFile(
    resolve(reportDirectory, "summary.json"),
    `${JSON.stringify(summary)}\n`,
    { mode: 0o600 },
  );
  return summary;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runCli(process.argv.slice(2))
    .then((summary) => {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : "预演失败";
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}
