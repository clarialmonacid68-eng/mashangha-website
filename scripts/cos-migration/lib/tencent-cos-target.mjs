import COS from "cos-nodejs-sdk-v5";

function requiredEnvironment(environment, name) {
  const value = environment[name]?.trim();
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

function call(client, method, input) {
  return new Promise((resolve, reject) => {
    client[method](input, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });
}

async function toBuffer(body) {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (!body || typeof body[Symbol.asyncIterator] !== "function") {
    throw new Error("target_object_body_invalid");
  }
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function createTencentCosTarget(environment = process.env) {
  const bucket = requiredEnvironment(environment, "TENCENTCLOUD_COS_PRIVATE_BUCKET");
  const region = requiredEnvironment(environment, "TENCENTCLOUD_COS_REGION");
  const client = new COS({
    SecretId: requiredEnvironment(environment, "TENCENTCLOUD_COS_SECRET_ID"),
    SecretKey: requiredEnvironment(environment, "TENCENTCLOUD_COS_SECRET_KEY"),
  });
  const request = (input) => ({ Bucket: bucket, Region: region, ...input });

  return {
    async getObject(key) {
      const result = await call(client, "getObject", request({ Key: key }));
      return toBuffer(result.Body);
    },
    async headObject(key) {
      const result = await call(client, "headObject", request({ Key: key }));
      const sizeBytes = Number(result.headers?.["content-length"]);
      if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
        throw new Error("target_object_metadata_invalid");
      }
      return { sizeBytes };
    },
    async putObject({ acl, contentType, contents, key }) {
      await call(
        client,
        "putObject",
        request({
          ACL: acl,
          Body: contents,
          ContentType: contentType ?? "application/octet-stream",
          Key: key,
        }),
      );
    },
  };
}
