'use strict';
module.exports = async function readSmallJson(req) {
  let raw = req.body;
  if (raw == null) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 1024) throw Error('size');
      chunks.push(Buffer.from(chunk));
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw)) > 1024) throw Error('size');
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
};
