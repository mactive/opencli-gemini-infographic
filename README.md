# opencli-gemini

[OpenCLI](https://github.com/jackwener/opencli) plugin for Google Gemini — turn Gemini into a CLI tool for batch image generation workflows.

## 原理

OpenCLI 通过 Chrome DevTools Protocol (CDP) 复用你已登录的 Chrome 浏览器会话，无需额外配置账号或 API Key。本插件在此基础上封装了三条针对 Gemini 的命令：

```
Chrome (已登录 Gemini)
        ↑  CDP
  OpenCLI daemon (port 19825)
        ↑  IPage interface
  opencli-gemini plugin
    ├── parsemd   — 本地解析 Markdown，不需要浏览器
    ├── submit    — 逐段提交内容到 Gemini，等待每段生成完毕再继续
    └── download  — 滚动页面收集所有生成图片，逐张触发原生下载
```

### submit 工作流

1. 导航到指定的 Gemini 对话页
2. （可选）自动切换到 Pro 模式
3. 轮询 `button.send-button.submit` 确认输入框就绪
4. 通过 `execCommand('insertText')` 填入当前段落内容（兼容 Quill 富文本编辑器）
5. 发送 `Meta+Enter` 提交
6. 等待按钮变为 `.stop`（开始生成）→ 再等待变回 `.submit`（生成完毕）
7. 循环处理下一段，支持 `--start N` 断点续传

### download 工作流

1. 导航到指定的 Gemini 对话页
2. 反复向上滚动 `.chat-history-scroll-container` 触发懒加载，直到页面不再变化
3. 收集所有 `img[src*="lh3.googleusercontent.com/gg/"]` 的唯一 URL
4. 对每张图片找到同一个 `.overlay-container` 里的下载按钮并点击
5. 监听 `.mat-mdc-snack-bar-label` 的文本（"正在下载" → "已下载"）确认下载完成
6. 支持 `--start N` 跳过已下载的图片，支持自动重试

---

## 安装

### 前置条件

1. 安装并配置好 [OpenCLI](https://github.com/jackwener/opencli)
2. Chrome 已安装 OpenCLI Browser Bridge 扩展并登录 Gemini

### 从本地安装

```bash
opencli plugin install ./openali-gemini
```

### 从 GitHub 安装

```bash
opencli plugin install github:<your-username>/openali-gemini
```

---

## 命令

### `gemini parsemd` — 解析 Markdown 文件

在不启动浏览器的情况下，预览 Markdown 文件会被分成哪些段落。

**分段规则（与 submit 完全一致）：**
- 优先按文件中第一个出现的标题级别分割（如全文第一个标题是 `## `，则按所有 `## ` 分段）
- 若无标题，则按 `---` 或 `***` 分隔符分段

```bash
opencli gemini parsemd <file> [--start N]
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `file` | string | 必填 | Markdown 文件路径 |
| `--start` | number | 1 | 从第 N 段开始显示（1-based） |

**示例：**

```bash
# 预览所有段落
opencli gemini parsemd ./prompts.md

# 查看从第 10 段起的内容
opencli gemini parsemd ./prompts.md --start 10

# 以 JSON 格式输出
opencli gemini parsemd ./prompts.md --format json
```

**输出列：** `index` / `chars` / `preview`

---

### `gemini submit` — 批量提交到 Gemini

将 Markdown 文件按段落逐一提交到指定 Gemini 对话页，等待每段图片生成完毕后再继续。

```bash
opencli gemini submit <file> --url <gemini-url> [options]
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `file` | string | 必填 | Markdown 文件路径 |
| `--url` | string | 必填 | Gemini 对话页 URL |
| `--start` | number | 1 | 从第 N 段开始（断点续传，1-based） |
| `--pro` | boolean | true | 是否自动切换到 Pro 模式 |
| `--timeout` | number | 300 | 每段生成的最长等待秒数 |

**示例：**

```bash
# 提交完整文件
opencli gemini submit ./prompts.md --url "https://gemini.google.com/app/abc123"

# 从第 8 段续传（前 7 段已生成）
opencli gemini submit ./prompts.md --url "https://gemini.google.com/app/abc123" --start 8

# 不切换 Pro 模式，超时设为 10 分钟
opencli gemini submit ./prompts.md --url "https://gemini.google.com/app/abc123" --no-pro --timeout 600
```

**输出列：** `section` / `total` / `status` / `elapsed`

---

### `gemini download` — 下载生成图片

滚动 Gemini 对话页面，收集所有已生成的图片并逐张触发原生下载（存入浏览器默认下载目录）。

```bash
opencli gemini download <url> [options]
```

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `url` | string | 必填 | Gemini 对话页 URL |
| `--start` | number | 1 | 从第 N 张图开始（跳过已下载，1-based） |
| `--retries` | number | 3 | 每张图片下载失败时的重试次数 |

**示例：**

```bash
# 下载页面全部图片
opencli gemini download "https://gemini.google.com/app/abc123"

# 跳过前 5 张，从第 6 张开始
opencli gemini download "https://gemini.google.com/app/abc123" --start 6

# 最多重试 5 次
opencli gemini download "https://gemini.google.com/app/abc123" --retries 5
```

**输出列：** `index` / `total` / `status`

---

## 典型完整工作流

```bash
# 1. 预览分段，确认内容正确
opencli gemini parsemd ./oil.md

# 2. 在 Gemini 新建一个对话，拿到 URL，然后批量提交
opencli gemini submit ./oil.md --url "https://gemini.google.com/app/abc123"

# 3. 提交完成后，下载全部生成图片
opencli gemini download "https://gemini.google.com/app/abc123"

# 4. 如果中途中断，用 --start 续传
opencli gemini submit ./oil.md --url "https://gemini.google.com/app/abc123" --start 12
opencli gemini download "https://gemini.google.com/app/abc123" --start 12
```

---

## Markdown 文件格式

支持两种分段方式：

**方式一：同级标题分段**（推荐）

```markdown
## 第一幅：工业革命
请生成图片
工厂烟囱林立，蒸汽机轰鸣...

## 第二幅：石油时代
请生成图片
德克萨斯油田，钻井平台...
```

**方式二：水平线分隔**

```markdown
请生成图片
第一个场景的描述内容...

---

请生成图片
第二个场景的描述内容...
```
