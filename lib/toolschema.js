// toolschema.js —— 把「简写参数 DSL」翻成标准 JSON Schema。
// 缘由（2026-10-23 真机踩坑）：工具参数原本写成简写 DSL——
//   parameters: { what: { type:'string', required:true } }
// 本地看着舒服，但 @deepseek-ai/dsh-tools 在插件进程里解析不到（宿主运行时内部
// 提供，报 MODULE_NOT_FOUND），defineTool 的 try/catch 兜底成 spec => spec，
// 简写原封不动发给 provider，provider 报 Invalid schema for function 'bili_look':
// schema must be a JSON Schema of 'type: "object"', got 'type: null'。
// 结果她每一次唤醒都在第一步失败，报告显示「她今天什么都没说」——一个被错误
// 伪装成性格的假象。官方工具（read / grep / present …）发的都是完整 JSON Schema：
// { type:'object', properties:{...}, required:[...] }。所以这里在注册时就把简写
// 变成标准 JSON Schema，不再赌宿主帮我们转。

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// 单个属性：剥掉 DSL 专有的 required，递归处理 items / properties；
// 不是对象就退化成 { type: 'string' }。
const toProp = (spec) => {
  if (!isPlainObject(spec)) return { type: 'string' }
  const result = {}
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'required') continue // DSL 专有，交给根级的 required 数组
    if (key === 'items') { result.items = toProp(value); continue }
    if (key === 'properties') {
      const nested = {}
      for (const [name, child] of Object.entries(value ?? {})) nested[name] = toProp(child)
      result.properties = nested
      continue
    }
    result[key] = value
  }
  if (!result.type) result.type = 'string'
  return result
}

// @param {object} dsl 简写参数表：{ 参数名: { type, required?, ... } }
// @returns {object} 标准 JSON Schema
export const toJsonSchema = (dsl) => {
  // 已经是标准形态也不能原样返回（2026-11-05 真机事故）：pet_play 的参数写成
  // { type:'object', properties:{ x:{ type:'string', required:true } } }，属性里的
  // DSL required:true 被直接放行送到 provider：true is not of type "array"。
  // 一条坏 schema 会让那一轮所有工具调用一起失败。所以标准形态也要过一遍：
  // 属性里的 required 提到根上，根上已有数组保留。
  if (isPlainObject(dsl) && dsl.type === 'object' && isPlainObject(dsl.properties)) {
    const props = {}
    const requiredList = Array.isArray(dsl.required) ? dsl.required.filter((k) => typeof k === 'string') : []
    for (const [name, spec] of Object.entries(dsl.properties)) {
      props[name] = toProp(spec)
      if (isPlainObject(spec) && spec.required === true && !requiredList.includes(name)) requiredList.push(name)
    }
    const result = {}
    result.type = 'object'
    result.properties = props
    if (requiredList.length) { result.required = requiredList }
    if (dsl.additionalProperties !== undefined) result.additionalProperties = dsl.additionalProperties
    return result /* 标准形态过一遍 */
  }
  // 简写表：{ 参数名: 属性 }；属性上的 required:true 收集进根级 required 数组
  const props = {}
  const requiredList = []
  for (const [name, spec] of Object.entries(isPlainObject(dsl) ? dsl : {})) {
    props[name] = toProp(spec)
    if (isPlainObject(spec) && spec.required === true) requiredList.push(name)
  }
  const result = { type: 'object', properties: props }
  if (requiredList.length) { result.required = requiredList }
  result.additionalProperties = false // provider 只认根级 required 数组
  return result /* 简写形态 */
}
