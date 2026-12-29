const {app,BrowserWindow,ipcMain,shell,clipboard,dialog} = require('electron')
const {spawn,execFile} = require('node:child_process')
const {createInterface} = require('node:readline')
const exec = require('node:util').promisify(execFile)
const path = require('node:path')
const {existsSync,promises:fs} = require('node:fs')
const {randomUUID} = require('node:crypto')
const pty = require('node-pty')
const {productName} = require('./package.json')
app.setName(productName)
ipcMain.on('appName',event=>{ event.returnValue = productName })
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData',path.join(app.getPath('appData'),productName))
const icon = path.join(__dirname,'assets/icon.png')
// Finder does not inherit the shell's PATH.
const env = {...process.env,TERM:'xterm-256color',PATH:[
  process.env.PATH,
  path.join(app.getPath('appData'),'com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS'),
  path.join(app.getPath('home'),'.bun/bin'),'/opt/homebrew/bin','/usr/local/bin'
].join(path.delimiter)}
delete env.REX_SESSION
delete env.REX_BLOCK
const {connectTailnet} = require('./tailnet.cjs')
delete env.REXA_SERVER
delete env.REX_SERVER
let remote
const routes = new Map()
function route(session) {
  const host = routes.get(session)
  if (host===undefined || (host && host!==remote)) throw Error('Host disconnected. Refresh the board.')
  return host
}
function assertHost(session,host) {
  if (route(session)!==host) throw Error('Host changed. Refresh the board.')
}
const flags = host=>host ? ['-S',host.socket,'--autostart=false'] : []
const run = async (host,...args)=>(await exec('rex',[...flags(host),...args],{env})).stdout
const rex = (...args)=>run(route(args[0]==='session'?args[2]:args[args.indexOf('-s')+1]),...args)
const json = async (...args) => JSON.parse(await rex(...args,'--json'))
const streams = new Map(), watchers = new Map(), windows = new Map()
let win
function send(channel,...args) {
  if (!win.isDestroyed()) win.webContents.send(channel,...args)
}
function detach(id) {
  const child = streams.get(id)
  streams.delete(id)
  child?.kill()
}
const call = async (session,block,method,args={}) =>
  JSON.parse(await rex('block','call','-s',session,'-b',block,method,JSON.stringify(args)))
function expiredResult(error) {
  return /\bnot found: result \d+ \(status=404 code=not_found\)/.test(error.stderr)
}
async function screenLines(session,block,retry=true) {
  const result = await call(session,block,'format',{trim:true,unwrap:true,max_bytes:16384})
  let text = result.content
  if (result.id) {
    // Rex returns scrollback first. Read only its tail, not the entire blob.
    const offset = Math.max(0,result.total-8192)
    try {
      text = (await call(session,block,'blob_read',{id:result.id,offset,max_bytes:65536})).data
    } catch(error) {
      if (!expiredResult(error)) throw error
      if (retry) return screenLines(session,block,false)
      throw Error('Terminal snapshot expired. Try again.')
    }
  }
  return text.split('\n').map(line=>line.trimEnd())
}
function preview(lines) {
  const end = lines.findLastIndex(line=>line.trimStart().startsWith('π >'))
  return lines.slice(0,end<0 ? lines.length : end).map(line=>line.trim().replace(/(?:\u{10eeee}\p{M}*)+/gu,'[Image]'))
    .filter(line=>line && !/^[─━═│╭╰┌└\s]+$|^※ recap:|· .*tok · .*this turn$|^Session [\da-f]{8}$|% left · resets |^╰─|^π >/.test(line))
    .slice(-2).map(line=>line.slice(0,300))
}
function windowTab(session,block) {
  for (const item of windows.values()) {
    if (item.session!==session) continue
    const tab = item.tabs.find(t=>t.id===block)
    if (tab) return tab
  }
}
async function status(session,block) {
  const {records} = await call(session,block,'program_status')
  const agent = records.find(r=>r.effective_app==='omp' && r.owner?.name==='omp')
  const updated = Math.max(0,...records.map(r=>Date.parse(r.updated_at)))
  const response = Math.max(0,...records.filter(r=>['blocked','error','done'].includes(r.state)).map(r=>Date.parse(r.updated_at)))
  // A preview is optional. Rejecting the entire window here detaches its live PTY.
  const [lines,title] = await Promise.all([screenLines(session,block).then(preview).catch(()=>windowTab(session,block)?.lines ?? []),
    agent && !agent.title ? call(session,block,'title').catch(()=>null) : null])
  const ompTitle = agent?.title?.trim() || (title?.owner?.name==='omp' && title.owner.pid===agent.owner.pid ? title.title.trim() : '')
  const finished = Math.max(0,...records.filter(r=>r.state==='done').map(r=>Date.parse(r.updated_at)))
  return {states:records.map(r=>r.state),updated,response,finished,pid:agent?.owner.pid,ompTitle,lines}
}
async function checkAgent(session,block,pid) {
  const [{foreground},{records},{modes}] = await Promise.all(['process','program_status','modes'].map(m=>call(session,block,m)))
  const agent = records.find(r=>r.effective_app==='omp' && r.owner?.pid===pid && r.owner.name==='omp')
  if (!agent || foreground?.pid!==pid || foreground.name!=='omp' || !modes.some(m=>m.number===2004 && m.set))
    throw Error('OMP changed or exited. Open the pane to check it.')
  if (records.some(r=>r.kind==='permission'||r.kind==='auth')) throw Error('Respond to this request in the terminal.')
}
ipcMain.handle('reply',async(_,id,block,pid,text)=>{
  const item = windows.get(id)
  if (!pid || !item?.tabs.some(t=>t.id===block && t.pid===pid)) throw Error('Target changed. Select the pane again.')
  if (typeof text!=='string' || !text.trim() || /[\x00-\x08\x0b-\x1f\x7f]/.test(text)) throw Error('Enter plain text.')
  const {session} = item
  const lines = await screenLines(session,block)
  const header = lines.findLastIndex(line=>line.trimStart().startsWith('π >'))
  if (header<0 || lines[header+1]?.trim()!=='╰─' || /^\s{3}\S/.test(lines[header+2] || ''))
    throw Error('No empty OMP prompt detected. Check the pane before sending.')
  await checkAgent(session,block,pid)
  await pasteText(session,block,text)
  await checkAgent(session,block,pid)
  await rex('send-key','-s',session,'-b',block,'enter')
})
async function pasteText(session,block,text) {
  const payload = JSON.stringify({block_id:block,event:{type:'paste',payload:{text}}})
  await new Promise((resolve,reject)=>{
    const child = execFile('rex',[...flags(route(session)),'api','call','-s',session,'block.event','-'],{env},err=>err?reject(Error('Paste failed. Check the pane.')):resolve())
    child.stdin.on('error',reject)
    child.stdin.end(payload)
  })
}
function watch(session) {
  if (watchers.has(session)) return watchers.get(session).schedule
  const child = spawn('rex',[...flags(route(session)),'events','-s',session,'--json'],{env,stdio:['ignore','pipe','ignore']})
  watchers.set(session,child)
  const pending = new Map()
  child.schedule = block=>{
    clearTimeout(pending.get(block))
    const timer = setTimeout(async()=>{
      try {
        const info = await status(session,block)
        if (pending.get(block)!==timer || watchers.get(session)!==child) return
        const tab = windowTab(session,block)
        if (tab) {
          Object.assign(tab,info)
          send('status',block,info)
        }
      } catch {
        if (pending.get(block)===timer && watchers.get(session)===child && windowTab(session,block)) send('refresh')
      } finally { if (pending.get(block)===timer) pending.delete(block) }
    },80)
    pending.set(block,timer)
  }
  createInterface({input:child.stdout}).on('line',line=>{
    const event = JSON.parse(line).payload?.event
    if (event?.type!=='block_event' || !['program_status_changed','title_changed'].includes(event.payload.name)) return
    child.schedule(event.payload.block_id)
  })
  child.on('exit',()=>{
    pending.forEach(clearTimeout)
    if (watchers.get(session)!==child) return
    watchers.delete(session)
    setTimeout(()=>send('refresh'),1500)
  })
  return child.schedule
}
function leaves(node) {
  return node.split ? [...leaves(node.split.before),...leaves(node.split.after)] : [node]
}
async function sessionWindows(session) {
  // Rex omits windows after the last window closes, but the session is reusable.
  return (await json('session','inspect',session)).windows ?? []
}
function windowItem(session,label,w) {
  const tabs = []
  w.layers.forEach((layer,index)=>{
    const blocks = new Map(layer.blocks.map(b=>[b.block_id,b]))
    for (const {block_id,rect} of leaves(layer.layout)) {
      const b = blocks.get(block_id)
      if (b?.creator_name!=='com.superlogical.terminal') continue
      tabs.push({id:block_id,rect,layer:index,name:b.label && b.label!=='shell'?b.label:`Pane ${tabs.length+1}`})
    }
  })
  const host = route(session)?.address || ''
  return {id:w.window_id,session,host,group:label || session.slice(-8),name:w.label,active:w.focused_block_id,tabs}
}
async function view({session_id:session,label}) {
  const items = await sessionWindows(session)
  watch(session)
  return Promise.all(items.map(async w=>{
    const item = windowItem(session,label,w)
    item.tabs = await Promise.all(item.tabs.map(async tab=>({...await status(session,tab.id),...tab})))
    return item
  }))
}
function emptyStatus() {
  return {states:[],updated:0,response:0,finished:0,ompTitle:'',lines:[]}
}
function applyLayout(item,window) {
  const {id,session,group,tabs} = item
  listVersion++
  if (!window) {
    windows.delete(id)
    for (const tab of tabs) detach(tab.id)
    return
  }
  const state = windowItem(session,group,window)
  const known = new Map(tabs.map(tab=>[tab.id,tab]))
  state.tabs = state.tabs.map(tab=>({...(known.get(tab.id) ?? emptyStatus()),...tab}))
  windows.set(id,state)
  for (const tab of tabs) if (!state.tabs.some(t=>t.id===tab.id)) detach(tab.id)
  for (const tab of state.tabs) if (!known.has(tab.id)) watch(session)(tab.id)
  return state
}
ipcMain.handle('finish',async(_,id,session)=>{
  const item = windows.get(id)
  if (!item || item.session!==session) throw Error('Window changed. Refresh the board.')
  await rex('window','close','-s',session,id)
  applyLayout(windows.get(id) ?? item)
})
// The cursor belongs to the same immutable VT snapshot as the initial paint.
ipcMain.handle('history',async(_,id,block)=>{
  const item = windows.get(id)
  const child = streams.get(block)
  if (!child || !item?.tabs.some(t=>t.id===block)) return null
  let cursor = child.history
  let skip = 0, data
  if (cursor===undefined) {
    // OMP may be in a temporary alternate buffer during the initial resize.
    // Snapshot the normal screen on return, excluding its already-live rows.
    skip = child.rows
    const snapshot = await call(item.session,block,'format',{format:'vt',max_bytes:4096})
    if (!snapshot.id) data = snapshot.content
    cursor = {id:snapshot.id,end:snapshot.total ?? Buffer.byteLength(snapshot.content),cols:child.cols}
  }
  if (!cursor) return null
  const start = Math.max(0,cursor.end-(skip ? 131072 : 32768))
  if (data===undefined) {
    const result = await call(item.session,block,'blob_read',{id:cursor.id,offset:start,max_bytes:819200})
    data = result.data
  }
  const bytes = Buffer.from(data).subarray(0,cursor.end-start)
  // Drop the partial first row. A blob read may start inside a UTF-8 sequence.
  let first = start ? bytes.indexOf(10)+1 : 0
  let last = bytes.length
  if (skip) {
    for (let i=0;i<skip && last>0;i++) last = bytes.lastIndexOf(10,last-1)
    let boundary = last
    for (let i=0;i<300 && boundary>0;i++) boundary = bytes.lastIndexOf(10,boundary-1)
    first = Math.max(first,boundary+1)
    last++
  }
  if ((start && !first) || first>=last) return null
  const end = start+first
  child.history = end ? {...cursor,end} : null
  return {text:bytes.toString('utf8',first,last),cols:cursor.cols,more:!!end}
})
ipcMain.handle('peek',async(_,id)=>{
  const item = windows.get(id)
  if (!item?.tabs.length) throw Error('No terminal available')
  const block = item.tabs.find(t=>t.id===item.active) || item.tabs[0]
  return (await screenLines(item.session,block.id)).slice(-60).join('\n').trimEnd().replace(/(?:\u{10eeee}\p{M}*)+/gu,'[Image]')
})
ipcMain.handle('host',async(_,address)=>{
  if (address===remote?.address) return address
  const next = address ? await connectTailnet(address) : null
  if (next) {
    try { await run(next,'--timeout','5s','ls','--json') }
    catch { next.close(); throw Error('Cannot reach Rex. Check the Tailscale address, login and access rules.') }
  }
  remote?.close()
  remote = next
  listVersion++
  return next?.address || ''
})
async function sessionsFor(host) {
  const {sessions} = JSON.parse(await run(host,'ls','--json'))
  if (host && host!==remote) throw Error('Host changed.')
  return sessions.map(s=>({...s,host:host?.address || '',server:host}))
}
// A new card or host change invalidates both phases of a board refresh.
let listVersion = 0
ipcMain.handle('list',async()=>{
  const version = ++listVersion
  const endpoints = remote ? [null,remote] : [null]
  const results = await Promise.allSettled(endpoints.map(sessionsFor))
  if (version!==listVersion) return null
  const sessions = results.flatMap(r=>r.status==='fulfilled'?r.value:[])
  const servers = new Map(sessions.map(s=>[s.session_id,s.server]))
  if (servers.size!==sessions.length) throw Error('Duplicate sessions. Is this the same Rex server?')
  for (const [id,child] of watchers) if (servers.get(id)!==routes.get(id)) {watchers.delete(id);child.kill()}
  routes.clear()
  for (const [id,server] of servers) routes.set(id,server)
  const views = await Promise.allSettled(sessions.map(async s=>{
    try { return await view(s) }
    catch (error) {
      // A session can exit between `ls` and inspection or pane status.
      if (error.stderr?.trim()===`Error: session target "${s.session_id}" not found`) return []
      throw error
    }
  }))
  if (version!==listVersion) return null
  const result = views.flatMap(r=>r.status==='fulfilled'?r.value:[])
  const warning = [...results,...views].filter(r=>r.status==='rejected').map(r=>r.reason.message).join(' · ')
  windows.clear()
  for (const item of result) windows.set(item.id,item)
  const live = new Set(result.flatMap(w=>w.tabs.map(t=>t.id)))
  for (const block of streams.keys()) if (!live.has(block)) detach(block)
  return {items:result,warning}
})
ipcMain.handle('sessions',async()=>{
  const results = await Promise.allSettled((remote?[null,remote]:[null]).map(sessionsFor))
  return results.flatMap(r=>r.status==='fulfilled'?r.value.map(({session_id,label,host})=>({session_id,label,host})):[])
})
ipcMain.handle('directory',async()=>{
  const result = await dialog.showOpenDialog(win,{properties:['openDirectory']})
  return result.filePaths[0]
})
ipcMain.handle('createWindow',async(_,{session,group,label,directory,omp,host})=>{
  const server = host ? remote : null
  if (host && server?.address!==host) throw Error('Remote host disconnected.')
  if (session && routes.has(session) && routes.get(session)!==server) throw Error('Host changed. Refresh the board.')
  const name = label.trim()
  if (name.startsWith('-') || name.length>128) throw Error('Use a name that does not begin with a dash.')
  const cwd = host ? directory.trim() : directory.trim().replace(/^~(?=\/|$)/,app.getPath('home'))
  if (cwd && !path.isAbsolute(cwd)) throw Error('Choose a directory or enter an absolute path.')
  const args = session ? ['window','new','-s',session] : ['session','new']
  if (!session && name) args.push('--window',name)
  if (cwd) args.push('-c',cwd)
  args.push('--json')
  if (name) args.push(name)
  if (omp) args.push('--','omp')
  const result = JSON.parse(await run(server,...args))
  const target = session || result.session_id
  const {window_id:id,block_ids} = session ? result : result.initial_windows[0]
  if ((server && server!==remote) || (routes.has(target) && routes.get(target)!==server))
    return {id,state:null}
  // Only a single pane has known geometry before the next board refresh.
  if ((!session && result.initial_windows.length!==1) || block_ids?.length!==1) return {id,state:null}
  listVersion++
  routes.set(target,server)
  const [active] = block_ids
  const tab = {id:active,rect:[0,0,1,1],layer:0,name:'Pane 1',...emptyStatus()}
  const state = {id,session:target,host:server?.address || '',group:(session?group:name) || target.slice(-8),
    name:name || `Window ${id.slice(-8)}`,active,tabs:[tab]}
  windows.set(id,state)
  watch(target)(active)
  return {id,state}
})
ipcMain.handle('rename',async(_,id,label)=>{
  const item = windows.get(id)
  if (!item || !label.trim()) throw Error('Enter a window name.')
  await rex('api','call','-s',item.session,'session.set_window_label',JSON.stringify({window_id:id,label:label.trim()}))
  item.name = label.trim()
  return item.name
})
ipcMain.handle('focusPane',async(_,id,pane)=>{
  const item = windows.get(id)
  if (!item?.tabs.some(t=>t.id===pane)) throw Error('Pane no longer exists.')
  await rex('block','focus','-s',item.session,pane)
  item.active = pane
})
ipcMain.handle('shortcut',async(_,id,pane,action)=>{
  const item = windows.get(id)
  if (!item || !item.tabs.some(t=>t.id===pane)) throw Error('Window changed. Refresh and try again.')
  const {session} = item
  const host = route(session)
  if (action==='right' || action==='below') {
    // Anchor by block, not the session focus (which another Rex client can change).
    await rex('split','-s',session,'-b',pane,`--split=${action}`)
  } else if (action==='pane' || action==='window') {
    const snapshot = await json('session','inspect',session)
    const current = snapshot.windows?.find(w=>w.window_id===id)
    assertHost(session,host)
    if (snapshot.active_window_id!==id || current?.focused_block_id!==pane)
      throw Error('Rex focus changed. Select the pane again.')
    if (action==='pane') await rex('block','close','-s',session,pane)
    else await rex('window','close','-s',session,id)
  } else if (action==='o' || ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(action)) {
    await rex('block','focus','-s',session,pane)
    assertHost(session,host)
    const direction = action==='o' ? {} : {direction:action.slice(5).toLowerCase()}
    await rex('api','call','-s',session,action==='o'?'session.focus_next_pane':'session.focus_direction',JSON.stringify({...direction,wrap:true}))
  } else if (/^[np0-9]$/.test(action)) {
    const items = await sessionWindows(session)
    const pos = items.findIndex(w=>w.window_id===id)
    if (pos<0) throw Error('Window closed')
    const index = action==='n' ? (pos+1)%items.length : action==='p' ? (pos+items.length-1)%items.length : (Number(action)||10)-1
    const target = items[index]
    if (!target) throw Error('No such window in this Rex session.')
    return {target:target.window_id}
  } else throw Error('Unknown shortcut')
  assertHost(session,host)
  const window = action==='window' ? undefined : (await sessionWindows(session)).find(w=>w.window_id===id)
  assertHost(session,host)
  const current = windows.get(id)
  return {state:current && applyLayout(current,window)}
})
ipcMain.handle('change',async(_,id,block)=>{
  const item = windows.get(id)
  if (!item) throw Error('Refresh windows first')
  const {session,tabs,active} = item
  const host = route(session)
  const pane = block || tabs.find(t=>t.id===active)?.id || tabs[0]?.id
  if (!tabs.some(t=>t.id===pane)) throw Error('No terminal pane in this window')
  if (block===null) await rex('split','-s',session,'-b',pane)
  else await rex('block','focus','-s',session,pane)
  assertHost(session,host)
  const window = (await sessionWindows(session)).find(w=>w.window_id===id)
  assertHost(session,host)
  const current = windows.get(id)
  if (!window || !current) throw Error('Window closed')
  if (block!==null && current!==item) return current
  return applyLayout(current,window)
})
ipcMain.on('attach',(_,windowId,id,cols,rows)=>{
  const item = windows.get(windowId)
  if (!item?.tabs.some(t=>t.id===id)) return
  detach(id)
  const host = routes.get(item.session)
  if (host===undefined || (host && host!==remote)) return
  const child = pty.spawn(path.join(__dirname,'node_modules/.rex-fixed/target/debug/rexa'),[item.session,id],{env:host?{...env,REXA_SERVER:host.socket}:env,cols,rows})
  streams.set(id,child)
  // Rex replays VT cells but not image bytes. Ask OMP to redraw once when
  // a restored screen contains Kitty placeholders without a transmission.
  let restored = false
  let initial = '', remaining
  child.onData(data=>{
    if (streams.get(id)!==child) return
    if (initial!==null) {
      if (remaining===undefined) {
        initial += data
        const end = initial.indexOf('\x07')
        if (end<0 && initial.length<128) return
        const header = /^\x1b\]777;rex-tail;(\d+);(\d+);(\d+)\x07/.exec(initial)
        child.history = header && +header[1] && +header[2] ? {id:+header[1],end:+header[2],cols} : null
        remaining = header ? Number(header[3]) : 0
        data = initial.slice(header?.[0].length || 0)
        initial = ''
      }
      initial += data
      remaining -= Buffer.byteLength(data)
      if (remaining>0) return
      data = initial
      if (data.startsWith('\x1bc\x1b[?1049h')) child.history = undefined
      initial = null
    }
    send('output',id,data)
    if (restored) return
    if (data.includes('\x1b_Ga=t,') || data.includes('\x1b_Ga=T,')) restored = true
    if (!restored && data.includes('\u{10eeee}') && windows.get(windowId)?.tabs.find(t=>t.id===id)?.pid) {
      restored = true
      const width = child.cols, height = child.rows
      child.resize(width+1,height)
      setTimeout(()=>{
        if (streams.get(id)===child && child.cols===width+1 && child.rows===height) child.resize(width,height)
      },120)
    }
  })
  child.onExit(()=>{
    if(streams.get(id)!==child) return
    streams.delete(id)
    send('output',id,null)
  })
})
ipcMain.on('copyText',(_,text)=>clipboard.writeText(text))
ipcMain.handle('paste',async({sender},block)=>{
  if (!clipboard.availableFormats().some(f=>f.startsWith('image/'))) return sender.paste()
  const child = streams.get(block)
  const item = [...windows.values()].find(w=>w.tabs.some(t=>t.id===block))
  if (!child || !item) return
  const {session} = item
  const host = route(session)
  const image = host && clipboard.readImage()
  const {foreground} = await call(session,block,'process')
  if (foreground?.name!=='omp') throw Error('Paste images into an OMP pane.')
  if (streams.get(block)!==child) return
  if (host) {
    if (image.isEmpty()) throw Error('Cannot read the clipboard image.')
    // The bundled CLI can support cp before the running Rex server updates.
    const bundled = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex'
    const cli = existsSync(bundled) ? bundled : 'rex'
    const file = `/tmp/rex-kanban-${randomUUID()}.png`
    await fs.writeFile(file,image.toPNG(),{flag:'wx',mode:0o600})
    try {
      await exec(cli,[...flags(host),'cp',file,`:${file}`],{env,timeout:60000})
    } catch {
      throw Error('Image upload failed. Check the Tailscale connection and Rex file transfer support.')
    } finally {
      await fs.unlink(file)
    }
    // OMP reads the remote file asynchronously. Paste its path without Enter.
    await checkAgent(session,block,foreground.pid)
    if (streams.get(block)===child && route(session)===host) await pasteText(session,block,file)
    return
  }
  // OMP handles Ctrl+V natively, including image conversion and attachment.
  child.write('\x16')
})
ipcMain.handle('openLink',(_,text)=>{
  const url = URL.parse(text)
  if (url && (url.protocol==='https:' || url.protocol==='http:')) return shell.openExternal(url.href)
})
ipcMain.on('detach',(_,id)=>detach(id))
ipcMain.on('input',(_,id,text)=>streams.get(id)?.write(text))
ipcMain.on('resize',(_,id,cols,rows)=>streams.get(id)?.resize(cols,rows))
const {openState} = require('./state.cjs')
app.whenReady().then(async()=>{
  app.dock?.setIcon(icon)
  win = new BrowserWindow({title:productName,icon,show:false,width:1280,height:760,backgroundColor:'#010102',webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true}})
  await openState()
  win.show()
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.webContents.on('did-start-loading',()=>streams.forEach((_,id)=>detach(id)))
  win.on('closed',()=>{
    streams.forEach((_,id)=>detach(id))
    watchers.forEach(child=>child.kill()); watchers.clear(); remote?.close(); app.quit()
  })
  await win.loadFile(path.join(__dirname,'index.html'))
}).catch(error=>{
  dialog.showErrorBox('Cannot open Rex Kanban',error.message)
  app.quit()
})
