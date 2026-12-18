'use strict';
// Synthetic owner-installed key for the in-process checkout gateway double.
// The production crypto and read path are exercised without networking or secrets.
const {createCipheriv,hkdfSync,randomBytes}=require('node:crypto');
module.exports=function vaultRow(config,secret) {
  const provider='wayforpay';
  if(!secret)return {provider,revision:1,envelope:null};
  const key=hkdfSync('sha256',Buffer.from(config.MEDAR_DB_SECRET_KEY),Buffer.from('medar:payment-vault:v1:'+config.SUPABASE_URL),Buffer.from('aes-256-gcm:payment-provider-secrets'),32);
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from('medar:provider-credentials:v1:wayforpay:2'));
  const bytes=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return {provider,revision:2,envelope:'v1.'+[nonce,bytes,cipher.getAuthTag()].map(b=>b.toString('base64url')).join('.')};
};
