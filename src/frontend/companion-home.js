(() => {
 const home=document.querySelector('#welcomeView');if(!home)return;
 const promise=document.createElement('section');promise.className='home-promise';promise.innerHTML='<h1>难开口的话，阿德陪你说</h1><p>把遇到的事告诉阿德，一起找到合适的回应。</p>';
 const oldHeading=home.querySelector(':scope > h1');if(oldHeading)oldHeading.remove();
 home.querySelector('.welcome-character p').textContent='你好，我是阿德 ♡';
 // The home has one input area: the AI conversation.
 for(const id of ['welcomeSearch','welcomeMic','welcomeVoiceStatus','welcomeReply'])home.querySelector('#'+id)?.remove();
 const chat=document.createElement('section');chat.className='home-smart-chat';chat.setAttribute('aria-label','和阿德智能对话');
 chat.id='adeHomeChat';
 const chatLink=new URL('/ade-chat.html?embed=1',location.href).href;
 chat.innerHTML='<div class="home-chat-toolbar"><span id="homeChatService" role="status">正在连接阿德…</span><button type="button" id="homeChatClear" disabled>重新聊</button></div><div class="home-chat-stage"><div class="home-chat-connection" role="status"><img src="/expressions/nod.webp" alt=""><strong>正在连接阿德…</strong><p>正在打开对话框，请稍等。</p><button type="button" class="home-chat-retry" hidden>重新连接</button></div><iframe title="和阿德智能对话" referrerpolicy="no-referrer" loading="eager" allow="microphone; autoplay" hidden></iframe></div>';
 chat.querySelector('iframe').src=chatLink;
 const puppetActions=home.querySelector('.mascot-actions');
 if(puppetActions){const details=document.createElement('details');details.className='home-avatar-actions';const summary=document.createElement('summary');summary.textContent='小动作';puppetActions.before(details);details.append(summary,puppetActions);}
 const companion=document.createElement('aside');companion.className='home-companion';companion.setAttribute('aria-label','阿德陪伴');
 const character=home.querySelector('.welcome-character');
 const privacy=document.createElement('small');privacy.className='home-privacy';privacy.textContent='文字经加密连接发送给问答服务。语音识别可能由浏览器在线处理，请勿提供敏感信息。';
 companion.append(character,privacy);
 const grid=document.createElement('section');grid.className='home-conversation-layout';grid.setAttribute('aria-label','和阿德聊聊');grid.append(companion,chat);
 home.prepend(promise,grid);
 const syncLayout=()=>{document.body.classList.toggle('ade-home-page',!home.hidden);};syncLayout();new MutationObserver(syncLayout).observe(home,{attributes:true,attributeFilter:['hidden']});
 const guide=document.querySelector('#guideDialog');
 if(guide){guide.querySelector('h2').textContent='先和阿德聊聊';const steps=guide.querySelectorAll('.guide-step');
 const guideText=[['把情况告诉阿德','在首页对话框打字，或按住说话。松开转文字，上滑可取消。'],['检查文字，再发送','确认草稿后点击发送，可以继续追问。']];
 steps.forEach((step,index)=>{if(guideText[index]){step.querySelector('strong').textContent=guideText[index][0];step.querySelector('span').textContent=guideText[index][1];}else{step.remove();}});
 const begin=guide.querySelector('#closeGuide');begin.textContent='开始和阿德聊';begin.addEventListener('click',()=>{chat.scrollIntoView({block:'start',behavior:'auto'});chat.querySelector('iframe').contentDocument?.querySelector('#input')?.focus({preventScroll:true});});}
 const navFaces=['smile','ready','letter','heart'];document.querySelectorAll('#bottomNav button').forEach((button,index)=>{const old=button.querySelector('.nav-icon');const face=window.AdeExpressions.image(navFaces[index]||'smile','nav-expression');if(old)old.replaceWith(face);else button.prepend(face);});
 const chatFrame=chat.querySelector('iframe'),chatOrigin=new URL(chatLink).origin;
 const connection=chat.querySelector('.home-chat-connection'),retry=chat.querySelector('.home-chat-retry');let connectTimer;
 function disconnected(){chat.querySelector('#homeChatService').textContent='阿德暂时未能连接';chat.querySelector('#homeChatClear').disabled=true;home.querySelector('.welcome-character')?.adeAvatar?.setState('idle');chatFrame.hidden=true;connection.hidden=false;connection.querySelector('strong').textContent='阿德暂时未能连接';connection.querySelector('p').textContent='请检查网络后重新连接。';retry.hidden=false;}
 function waitForConnection(){clearTimeout(connectTimer);chatFrame.hidden=true;connection.hidden=false;retry.hidden=true;connection.querySelector('strong').textContent='正在连接阿德…';connection.querySelector('p').textContent='正在打开对话框，请稍等。';connectTimer=setTimeout(disconnected,6000);}
 chat.querySelector('#homeChatClear').onclick=()=>chatFrame.contentWindow?.postMessage({type:'ade-clear'},chatOrigin);
 retry.onclick=()=>{waitForConnection();chatFrame.src=chatLink;};
 window.addEventListener('message',event=>{if(event.origin!==chatOrigin||event.source!==chatFrame.contentWindow)return;if(event.data?.type==='ade-chat-status'){chat.querySelector('#homeChatService').textContent=event.data.ready?'● 阿德已连接':'阿德正在连接…';chat.querySelector('#homeChatClear').disabled=!!event.data.busy;return;}if(event.data?.type==='ade-avatar-motion'){const avatar=home.querySelector('.welcome-character')?.adeAvatar;if(avatar){avatar.setState(event.data.mode);avatar.setSpeechLevel(event.data.level);}return;}if(event.data?.type==='ade-frame-loaded'){chatFrame.contentWindow?.postMessage({type:'ade-avatar-connect'},chatOrigin);clearTimeout(connectTimer);connection.hidden=true;chatFrame.hidden=false;}if(event.data?.type==='ade-frame-error'){clearTimeout(connectTimer);disconnected();}});
 chatFrame.addEventListener('load',()=>{chatFrame.contentWindow?.postMessage({type:'ade-avatar-connect'},chatOrigin);clearTimeout(connectTimer);connection.hidden=true;chatFrame.hidden=false;});
 chatFrame.addEventListener('error',()=>{clearTimeout(connectTimer);disconnected();});waitForConnection();
 const observer=new MutationObserver(()=>{if(home.hidden)chatFrame.contentWindow?.postMessage({type:'ade-pause'},chatOrigin);});observer.observe(home,{attributes:true,attributeFilter:['hidden']});
})();
