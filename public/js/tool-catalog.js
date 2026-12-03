(() => {
  const token=localStorage.getItem('token');
  if(!token){window.location.href='/';return;}
  const catalog=document.getElementById('tool-catalog');
  const catalogStatus=document.getElementById('catalog-status');
  const headers={Authorization:'Bearer '+token};

  catalog.addEventListener('click',async event=>{
    const button=event.target.closest('button[data-prompt]');
    if(!button) return;
    const prompt=TOOL_CHATGPT_PROMPTS[button.dataset.prompt];
    if(!prompt) return;

    const instructions=prompt+'\n\n'+TOOL_CHATGPT_COMMON_INSTRUCTIONS;
    const status=button.parentElement.querySelector('[role="status"]');
    status.textContent='';
    try{
      await navigator.clipboard.writeText(instructions);
      status.textContent='コピーしました。';
    }catch{
      const dialog=document.getElementById('tool-prompt-dialog');
      const field=document.getElementById('tool-prompt-text');
      field.value=instructions;
      if(!dialog.open) dialog.showModal();
      field.focus();
      field.select();
    }
  });

  fetch('/api/auth/me',{headers}).then(async response=>{
    if(!response.ok) throw new Error('ログイン情報を確認できません。再度ログインしてください。');
    const user=await response.json();
    if(user.needsPasswordChange){window.location.href='/';return;}
    if(!['生徒','管理者','クルー','セールス'].includes(user.role)) throw new Error('アクセス権限がありません。');
    catalogStatus.textContent='';
    catalog.hidden=false;
    globalThis.PortalSession?.start(user);
    try{
      const availability=await fetch('/api/tools/catalog-status',{headers});
      if(availability.ok&&(await availability.json()).legacyEnabled===true){
        catalog.querySelectorAll('.tool-legacy-link').forEach(link=>{link.hidden=false;});
      }
    }catch{
      // The ChatGPT actions work independently of the legacy tools.
    }
  }).catch(error=>{catalogStatus.textContent=error.message;});
})();
