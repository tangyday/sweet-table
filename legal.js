const c=window.SWEET_TABLE_CONFIG||{};
const email=(c.supportEmail||'').trim(), operator=(c.operatorName||'').trim();
for(const el of document.querySelectorAll('[data-email]')){el.textContent=email||'운영자 문의 이메일 설정 전';if(el.tagName==='A'&&email)el.href='mailto:'+email}
for(const el of document.querySelectorAll('[data-operator]'))el.textContent=operator||'운영자 명칭 설정 전';
for(const el of document.querySelectorAll('[data-region]'))el.textContent=c.firestoreRegion||'실제 Firestore 위치 확인 필요';
for(const el of document.querySelectorAll('[data-draft]'))el.hidden=!!(email&&operator&&c.policyReviewed);
