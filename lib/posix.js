// posix.js —— 交给模型的路径一律写成正斜杠。
// 宿主渲染 markdown 图片时把路径拼进 /api/file?path=，反斜杠在那一层取不到文件
// （C:\...\a.png 显示「图片无法预览」，C:/.../a.png 正常）。
// 她照抄工具给的路径，所以工具给出去的必须已是正斜杠。
// 只用于写进文本 / 交给模型的路径；内部读写文件继续用 node:path。

export const slashed = (p) => String(p ?? '').split('\\').join('/')
