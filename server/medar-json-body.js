'use strict';

async function readJsonSource(req, maxBytes) {
  const body = req.body;
  if (body != null) return body;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maxBytes) throw Error('size');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJsonSource(value, maxBytes) {
  if (typeof value !== 'string') return value;
  if (Buffer.byteLength(value) > maxBytes) throw Error('size');
  return JSON.parse(value);
}

module.exports = {readJsonSource, parseJsonSource};
