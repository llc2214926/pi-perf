import { LIMITS } from '../protocol.js';
import { performance } from 'node:perf_hooks';
export class CreditBuffer {
  constructor(send,onStall) {this.send=send;this.onStall=onStall;this.queue=[];this.bytes=0;this.seq=0;this.dropped=0;this.pending=null;this.closed=false;this.waiters=[];this.timer=setInterval(()=>this.pump(),250);this.timer.unref();}
  append(record) {
    if(this.closed)return false;
    const item={seq:++this.seq,...record},bytes=Buffer.byteLength(JSON.stringify(item));
    if(bytes>LIMITS.frameBytes/2||this.queue.length>=LIMITS.queueRecords||this.bytes+bytes>LIMITS.queueBytes){this.dropped++;return false;}
    this.queue.push({item,bytes});this.bytes+=bytes;return true;
  }
  pump() {
    if(this.closed)return;
    if(this.pending){if(performance.now()-this.pending.at>LIMITS.ackMs){this.onStall();}return;}
    if(!this.queue.length){for(const resolve of this.waiters.splice(0))resolve(true);return;}
    let bytes=0;const records=[];
    while(this.queue.length&&records.length<LIMITS.batchRecords&&bytes+this.queue[0].bytes<LIMITS.frameBytes-2048){const x=this.queue.shift();bytes+=x.bytes;this.bytes-=x.bytes;records.push(x.item);}
    this.pending={lastSeq:records.at(-1).seq,at:performance.now()};
    this.send('batch',{firstSeq:records[0].seq,lastSeq:this.pending.lastSeq,records});
  }
  ack(lastSeq) {if(this.pending?.lastSeq===lastSeq){this.pending=null;this.pump();}}
  async drain() {
    this.pump();if(!this.queue.length&&!this.pending)return true;
    let timer;
    const done=new Promise(resolve=>{this.waiters.push(resolve);timer=setTimeout(()=>resolve(false),LIMITS.flushMs);});
    const complete=await done;clearTimeout(timer);this.waiters=[];return complete;
  }
  close() {this.closed=true;clearInterval(this.timer);this.queue=[];this.bytes=0;this.pending=null;for(const resolve of this.waiters.splice(0))resolve(false);}
}
