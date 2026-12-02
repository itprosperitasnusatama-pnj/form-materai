// Ke mana data form dikirim.
//  apiUrl    : server sendiri (Windows Server lewat Cloudflare Tunnel). Jika diisi, ini yang dipakai.
//  scriptUrl : Google Apps Script (cadangan / mode uji coba) dipakai jika apiUrl kosong.
window.MATERAI_CONFIG = {
  apiUrl: 'https://form-materai.prosperitasnusatama.com/api/pengambilan', // Server PNJ lewat Cloudflare Tunnel permanen
  scriptUrl: 'https://script.google.com/macros/s/AKfycbzfSDonHKRVAwToQmCNagV0V4KL70Uq34qAN98PUJVxlym40S1rht72_kZn41LaWOqh/exec',
  timeoutMs: 30000
};
