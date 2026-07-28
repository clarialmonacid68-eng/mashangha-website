# 登录密码修改弹窗 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将账户设置页的登录密码表单改为默认隐藏、由按钮打开的可访问弹窗。

**Architecture:** `ChangePasswordForm` 保持为客户端入口，负责弹窗状态、焦点恢复和表单提交。现有服务端 action 与密码校验不变；仅增加本地对话框结构和样式。

**Tech Stack:** Next.js、React、TypeScript、Vitest、Testing Library、现有 CSS。

## Global Constraints

- 不增加第三方弹窗依赖。
- 关闭对话框时清除三个密码字段和提示信息。
- 表单提交、校验与成功跳转保持不变。
- 提交期间不得关闭对话框。
- 不部署或执行生产操作，除非用户另行授权。

---

### Task 1: 写入弹窗交互测试

**Files:**
- Modify: `tests/unit/auth/change-password-form.test.tsx`

**Interfaces:**
- Consumes: `ChangePasswordForm` React 组件。
- Produces: 默认隐藏、按钮打开、关闭清空的测试约束。

- [x] **Step 1: 写入默认隐藏和打开的失败测试**

```tsx
render(<ChangePasswordForm />);
expect(screen.queryByLabelText("当前密码")).not.toBeInTheDocument();
fireEvent.click(screen.getByRole("button", { name: "修改登录密码" }));
expect(screen.getByRole("dialog", { name: "修改登录密码" })).toBeInTheDocument();
```

- [x] **Step 2: 写入关闭后清空的失败测试**

```tsx
fireEvent.change(screen.getByLabelText("当前密码"), { target: { value: "Current-Password-Aa1!" } });
fireEvent.click(screen.getByRole("button", { name: "关闭修改密码" }));
fireEvent.click(screen.getByRole("button", { name: "修改登录密码" }));
expect(screen.getByLabelText("当前密码")).toHaveValue("");
```

- [x] **Step 3: 运行测试确认失败**

Run: `pnpm test -- tests/unit/auth/change-password-form.test.tsx`

Expected: FAIL，因为当前组件默认展示表单，尚未提供对话框。

### Task 2: 实现无依赖密码修改对话框

**Files:**
- Modify: `components/auth/change-password-form.tsx`
- Modify: `tests/unit/auth/change-password-form.test.tsx`

**Interfaces:**
- Consumes: `changePasswordAction({ currentPassword, newPassword, confirm })`。
- Produces: “修改登录密码”触发器、`role="dialog"`、`closeDialog()` 清空逻辑。

- [x] **Step 1: 添加状态、触发器引用和清空函数**

```tsx
const [open, setOpen] = useState(false);
const triggerRef = useRef<HTMLButtonElement>(null);
function resetForm() { setCurrentPassword(""); setNewPassword(""); setConfirm(""); setMessage(""); }
function closeDialog() { if (pending) return; setOpen(false); resetForm(); requestAnimationFrame(() => triggerRef.current?.focus()); }
```

- [x] **Step 2: 将现有表单放入语义化对话框**

```tsx
<Button ref={triggerRef} onClick={() => setOpen(true)} type="button">修改登录密码</Button>
{open ? <div className="password-dialog-backdrop" onMouseDown={closeDialog}>
  <section aria-labelledby="password-dialog-title" aria-modal="true" className="password-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog">
    <button aria-label="关闭修改密码" className="password-dialog-close" disabled={pending} onClick={closeDialog} type="button">×</button>
    <h2 id="password-dialog-title">修改登录密码</h2>
    <form className="auth-form" onSubmit={handleSubmit}>...</form>
  </section>
</div> : null}
```

- [x] **Step 3: 添加 Escape 关闭效果**

```tsx
useEffect(() => {
  if (!open) return;
  function onKeyDown(event: KeyboardEvent) { if (event.key === "Escape") closeDialog(); }
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}, [open, pending]);
```

- [x] **Step 4: 运行目标测试确认通过**

Run: `pnpm test -- tests/unit/auth/change-password-form.test.tsx`

Expected: PASS，包含新弹窗测试和既有提交测试。

- [x] **Step 5: 提交组件和测试**

Run: `git add components/auth/change-password-form.tsx tests/unit/auth/change-password-form.test.tsx && git commit -m "feat(settings): show password form in dialog"`

### Task 3: 添加响应式弹窗样式并完整验证

**Files:**
- Modify: `app/globals.css`

**Interfaces:**
- Consumes: `.password-dialog-backdrop`、`.password-dialog`、`.password-dialog-close`。
- Produces: 遮罩、居中卡片和窄屏适配。

- [x] **Step 1: 添加遮罩和对话框样式**

```css
.password-dialog-backdrop { align-items: center; background: rgb(15 23 42 / 48%); display: flex; inset: 0; justify-content: center; padding: 20px; position: fixed; z-index: 50; }
.password-dialog { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: 0 24px 72px rgb(15 23 42 / 24%); max-width: 560px; padding: 28px; position: relative; width: min(100%, 560px); }
.password-dialog-close { background: transparent; border: 0; color: var(--muted); cursor: pointer; font-size: 28px; line-height: 1; padding: 4px; position: absolute; right: 18px; top: 18px; }
```

- [x] **Step 2: 添加窄屏规则**

```css
@media (max-width: 640px) { .password-dialog-backdrop { align-items: flex-end; padding: 12px; } .password-dialog { border-radius: 18px 18px 12px 12px; max-height: calc(100vh - 24px); overflow: auto; } }
```

- [x] **Step 3: 运行完整验证并提交样式**

Run: `pnpm test && pnpm typecheck && pnpm build && git diff --check`

Expected: 所有命令退出码为 0。

Run: `git add app/globals.css && git commit -m "style(settings): add password dialog layout"`

## Self-Review

- Spec coverage: 三个任务覆盖默认隐藏、按钮打开、遮罩/关闭按钮/Escape、清空、焦点恢复、提交保护、可访问性、样式与验证。
- Placeholder scan: 未使用 TBD、TODO 或模糊实现步骤。
- Type consistency: `closeDialog()`、`resetForm()` 与 CSS 类名在计划中保持一致。
