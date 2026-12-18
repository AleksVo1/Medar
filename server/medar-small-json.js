'use strict';
const {readJsonSource, parseJsonSource} = require('./medar-json-body');
const maxBytes = 1024;
module.exports = async function readSmallJson(req) {
  let raw = await readJsonSource(req, maxBytes);
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (typeof raw !== 'string' && Buffer.byteLength(JSON.stringify(raw)) > maxBytes) throw Error('size');
  return parseJsonSource(raw, maxBytes);
};
