// Encrypts the builders' Facebook/Google tokens before they are stored
// (AES-256-GCM). Key: ADS_TOKEN_KEY on the server, else derived from
// JWT_SECRET. Changing the key means builders reconnect their accounts.
const crypto = require('crypto');

const key = () => crypto.createHash('sha256')
  .update(String(process.env.ADS_TOKEN_KEY || process.env.JWT_SECRET || 'homefeet-ads'))
  .digest();

const encrypt = (plain) => {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};

const decrypt = (enc) => {
  if (!enc) return '';
  try {
    const [iv, tag, data] = String(enc).split('.').map((s) => Buffer.from(s, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
};

module.exports = { encrypt, decrypt };
