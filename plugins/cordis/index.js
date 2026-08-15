// plugins/cordis/index.js — 正式 Cordis 插件包入口。
// 导出 name / inject / Config / apply，供 agent preset 的 agent.cordis.yml 以包名引用。
//
// preset 行示例：
//   - id: tool-browser-agent
//     name: 'dsh-browser-agent-cordis'
//     config:
//       cliPath: 'C:/Users/<you>/dsh-browser-agent/cli.mjs'
//
// 依赖（由 DeepSeek Harness 提供，peer）：
//   @deepseek-ai/dsh-tools（defineTool）、@deepseek-ai/schemastery（Config）

import { defineTool } from "@deepseek-ai/dsh-tools";
import z from "@deepseek-ai/schemastery";

const name = "dsh-browser-agent";

const Config = z.object({
  cliPath: z.string().required().description("cli.mjs 的绝对路径（正斜杠）"),
});

const inject = ["tools", "shell"];

function quoteArg(s) {
  const t = String(s);
  return '"' + t.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function readOut(out) {
  if (out === undefined || out === null) return "";
  if (typeof out === "string") return out;
  let t = out.text || "";
  if (out.truncated) t += "\n[truncated" + (out.spillPath ? ", full: " + out.spillPath : "") + "]";
  return t;
}

function apply(ctx, config) {
  const cliPath = config.cliPath;
  const sandboxPolicy = ctx.get("sandboxPolicy");

  async function runCli(op, args, exec) {
    const parts = ["node", quoteArg(cliPath), op];
    for (const a of args) parts.push(quoteArg(a));
    const command = parts.join(" ");
    const policy = sandboxPolicy ? sandboxPolicy.resolve(exec && exec.agent ? { session: exec.agent.session } : {}) : undefined;
    const spec = ctx.shell.resolve({
      command,
      timeoutMs: 60000,
      ...(policy ? { sandboxPolicy: policy } : {}),
      ...(exec && exec.signal ? { signal: exec.signal } : {}),
    });
    const result = await ctx.shell.run(spec);
    if (result.aborted) throw new Error("browser CLI call aborted");
    const code = result.exitCode;
    if (code !== 0) {
      const err = readOut(result.stderr).trim();
      throw new Error("browser CLI exited " + code + (err ? ": " + err : ""));
    }
    const text = readOut(result.stdout).trim();
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return text; }
  }

  function tool(name, description, parameters, execute) {
    return defineTool({
      name,
      description,
      parameters,
      output: {
        schema: { type: "json" },
        render: (_a, v) => [{ type: "text", text: JSON.stringify(v, null, 2) }],
      },
      execute,
    });
  }

  const defs = [
    tool("browser_status", "检查受控浏览器桥是否运行，返回当前页面 URL 与标题。", {}, function (a, exec) { return runCli("ping", [], exec); }),
    tool("browser_open", "在受控浏览器中打开一个 URL。", { url: { type: "string", required: true, description: "要打开的 URL" } }, function (a, exec) { return runCli("open", [a.url], exec); }),
    tool("browser_snapshot", "列出当前页面的可交互元素（ref 编号、标签、类型、id、placeholder、文本），供 browser_click / browser_type 使用。", {}, function (a, exec) { return runCli("snapshot", [], exec); }),
    tool("browser_text", "返回当前页面的可见文本。", {}, function (a, exec) { return runCli("text", [], exec); }),
    tool("browser_screenshot", "把当前页面截图保存为 PNG 文件。", { path: { type: "string", required: true, description: "保存 PNG 的绝对路径" } }, function (a, exec) { return runCli("screenshot", [a.path], exec); }),
    tool("browser_click", "按 ref 编号（来自 browser_snapshot）或可见文本点击一个元素。", { ref: { type: "string", required: true, description: "元素 ref 编号或可见文本" } }, function (a, exec) { return runCli("click", [a.ref], exec); }),
    tool("browser_type", "点击一个元素并输入文本。", { ref: { type: "string", required: true, description: "元素 ref 编号或可见文本" }, text: { type: "string", required: true, description: "要输入的文本" } }, function (a, exec) { return runCli("type", [a.ref, a.text], exec); }),
    tool("browser_eval", "在页面中执行一段 JavaScript 并返回其结果（JSON）。", { js: { type: "string", required: true, description: "JavaScript 表达式" } }, function (a, exec) { return runCli("eval", [a.js], exec); }),
    tool("browser_see", '对当前页面截图并用视觉模型（默认 GLM）描述。当你需要真正"看"页面布局、图片、验证码或视觉状态时使用。', { prompt: { type: "string", required: true, description: "要观察/描述的内容" } }, function (a, exec) { return runCli("see", [a.prompt], exec); }),
    tool("browser_vision", "用视觉模型描述一张本地图片。", { image: { type: "string", required: true, description: "图片文件路径" }, prompt: { type: "string", required: true, description: "要描述的内容" } }, function (a, exec) { return runCli("vision", [a.image, a.prompt], exec); }),
  ];

  for (const d of defs) ctx.tools.register(d);
}

export { apply, inject, name, Config };
