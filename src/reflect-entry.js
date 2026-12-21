/**
 * 第 2 层 · 反思接入（图纸第 2 层第 5 条）：refs 必须指回具体事；「我没想清楚」是合法出口（unsure）；
 * 重演单独入口（refs 指旧事、不催）；没料不写、不算失败。写盘全部经 reflect.js 的 recordReflection /
 * recordReplay，只做入口校验与有料才写编排：不改入参、不另写事件字段、不碰 fs 以外的东西。
 */
import { fail } from './errors.js';
import { guardedArg, recordReplay, recordReflection } from './reflect.js';
import { reflectionTrigger } from './reflection.js';

const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isBlank = (item) => item.trim() === '';

/** 反思写入入口：校验 unsure / tags / refs 硬规矩后原样交给 recordReflection。 */
export function writeReflection(args = {}) {
  return guardedArg('writeReflection', () => {
  const { file, body, refs = [], unsure = false, tags = [], now = () => new Date(), id, recallTaintRefs = [] } = args ?? {};
  if (typeof unsure !== 'boolean') {
    fail('E_BAD_ARGUMENT', 'writeReflection：unsure 必须是 boolean', { context: { field: 'unsure' } });
  }
  if (!isStringArray(tags)) {
    fail('E_BAD_ARGUMENT', 'writeReflection：tags 必须是字符串数组', { context: { field: 'tags' } });
  }
  if (unsure === false) {
    if (!isStringArray(refs) || refs.length === 0 || refs.some(isBlank)) {
      fail('E_BAD_ARGUMENT', 'writeReflection：refs 必须是非空字符串数组且每项非空（指回具体事）；没想清楚请走 unsure', {
        context: { field: 'refs' },
      });
    }
  }
  const finalTags = unsure && !tags.includes('unsure') ? [...tags, 'unsure'] : [...tags];
  return recordReflection({ file, body, refs, tags: finalTags, now, id, recallTaintRefs });
  });
}

/** 重演入口：refs 非空规则由 recordReplay 校验；不另写事件字段。 */
export function writeReplay(args = {}) {
  return guardedArg('writeReplay', () => {
  const { file, body, refs, tags = [], now = () => new Date(), id, recallTaintRefs = [] } = args ?? {};
  return recordReplay({ file, body, refs, tags, now, id, recallTaintRefs });
  });
}

/** 有料才写：先看 trigger 的 need；没料返回 attempted:false（不算失败、不建文件）；有料才调 writeReflection。 */
export function maybeWriteReflection(args = {}) {
  return guardedArg('maybeWriteReflection', () => {
  const { events, file, body, refs = [], unsure = false, tags = [], now = () => new Date(), triggerOptions = {}, id, recallTaintRefs = [] } = args ?? {};
  if (!Array.isArray(events)) {
    fail('E_BAD_ARGUMENT', 'maybeWriteReflection：events 必须是事件数组', { context: { field: 'events' } });
  }
  if (typeof unsure !== 'boolean') {
    fail('E_BAD_ARGUMENT', 'maybeWriteReflection：unsure 必须是 boolean', { context: { field: 'unsure' } });
  }
  if (!isStringArray(refs)) {
    fail('E_BAD_ARGUMENT', 'maybeWriteReflection：refs 必须是字符串数组', { context: { field: 'refs' } });
  }
  if (!isStringArray(tags)) {
    fail('E_BAD_ARGUMENT', 'maybeWriteReflection：tags 必须是字符串数组', { context: { field: 'tags' } });
  }
  const { need } = reflectionTrigger(events, triggerOptions);
  if (!need) return { attempted: false, wrote: false, need: false };
  const event = writeReflection({ file, body, refs, unsure, tags, now, id, recallTaintRefs });
  return { attempted: true, wrote: true, event, need: true };
  });
}
