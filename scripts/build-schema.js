import { REPORT_SHAPE } from '../src/report.js';
import { mkdir, writeFile } from 'node:fs/promises';
function jsonSchema(s) {
  if(Array.isArray(s))return {enum:s};
  if(typeof s==='object') {
    if('nullable' in s)return {anyOf:[{type:'null'},jsonSchema(s.nullable)]};
    if('text' in s)return {type:'string',maxLength:s.text};
    if('array' in s)return {type:'array',maxItems:s.max,items:jsonSchema(s.array)};
    return {type:'object',required:Object.keys(s),properties:Object.fromEntries(Object.entries(s).map(([k,v])=>[k,jsonSchema(v)]))};
  }
  if(s==='id')return {type:'string',pattern:'^[a-zA-Z0-9._:-]{1,80}$'};
  if(s==='date')return {type:'string',maxLength:80,description:'Must be accepted by Date.parse; producers use ISO 8601'};
  if(s==='boolean')return {type:s};
  return {type:s==='integer'?'integer':'number',minimum:s==='signed'?-1e12:0,maximum:s==='timestamp'?Number.MAX_SAFE_INTEGER:1e12};
}
await mkdir(new URL('../docs/',import.meta.url),{recursive:true});
await writeFile(new URL('../docs/report-v2.schema.json',import.meta.url),JSON.stringify({$schema:'https://json-schema.org/draft/2020-12/schema',title:'Pi Perf report v2',...jsonSchema(REPORT_SHAPE)},null,2)+'\n');
