const {Terminal,FitAddon,WebLinksAddon,ImageAddon} = RexTerminal
document.title = document.querySelector('header b').textContent = board.name
const lanes = [...document.querySelectorAll('article')]
const cards = new Map()
const names = document.querySelector('#names')
const dialog = document.querySelector('dialog')
const input = dialog.querySelector('input')
const saved = {...board.state}
function save(key,value) {
  const next = value===null ? null : String(value)
  if ((saved[key] ?? null)===next) return
  board.save(key,next)
  if (next===null) delete saved[key]
  else saved[key] = next
}
const boards = JSON.parse(saved.boards)
let selected = Number(saved.selectedBoard || 0)
const assignment = id => Number(saved[`board:${id}`] || 0)
const selectionKey = ()=>`selection:${selected}`
const visibleCards = lane=>[...lane.querySelectorAll('.card:not([hidden],.closed)')].sort((a,b)=>a.style.order-b.style.order)
function restoreSelection() {
  if (document.querySelector('dialog[open],.big')) return
  const id = saved[selectionKey()]
  const card = id && document.querySelector(`[data-window="${CSS.escape(id)}"]:not([hidden])`)
  if (card) {
    card.querySelector('.title').focus({preventScroll:true})
    card.scrollIntoView({block:'nearest'})
  }
}
document.addEventListener('focusin',event=>{
  const card = event.target.closest('.card[data-window]')
  if (card && !card.hidden) {
    card.dataset.visited = performance.now()
    save(selectionKey(),card.dataset.window)
  }
})
function rememberNeighbor(card) {
  if (card.hidden || saved[selectionKey()]!==card.dataset.window) return
  const lane = card.parentElement
  const items = visibleCards(lane)
  const i = items.indexOf(card)
  const column = lanes.indexOf(lane)
  const next = items[i+1] || items[i-1] || lanes.filter(l=>l!==lane)
    .sort((a,b)=>Math.abs(lanes.indexOf(a)-column)-Math.abs(lanes.indexOf(b)-column)).flatMap(visibleCards)[0]
  save(selectionKey(),next?.dataset.window ?? null)
}
const confirmationDialog = document.querySelector('#finishWindow')
// One SQLite state row per tag, including tags with no remaining cards.
const tags = new Map(Object.entries(saved).filter(([key])=>key.startsWith('tag:'))
  .map(([key,value])=>[key.slice(4),new Set(JSON.parse(value))]))
const tagsFor = id=>[...tags.keys()].filter(name=>tags.get(name).has(id))
function setTag(name,ids) {
  save(`tag:${name}`,ids ? JSON.stringify([...ids]) : null)
  if (ids) tags.set(name,ids)
  else tags.delete(name)
}
const filterTags = document.querySelector('#filterTags')
const picker = document.querySelector('#tagPicker')
const query = picker.querySelector('input')
const options = picker.querySelector('#tagOptions')
const help = picker.querySelector('small')
let tagFilter = '', previewTags = null
function matchesTags(id) {
  if (previewTags) return previewTags.some(name=>tags.get(name).has(id))
  return !tagFilter || tags.get(tagFilter).has(id)
}
function applyTags() {
  filterTags.textContent = tagFilter ? `#${tagFilter}` : 'Filter tags'
  filterTags.setAttribute('aria-pressed',!!tagFilter)
  for (const card of cards.values()) card.filter()
  showHistory()
  count()
}
function openTags(id) {
  const editing = !!id
  let choices, index, deleting
  picker.classList.toggle('filtering',!editing)
  picker.querySelector('label').textContent = editing ? 'Card tags' : 'Filter board by tag'
  query.placeholder = editing ? 'Find or create a tag' : 'Find a tag'
  query.value = ''
  function highlight(next) {
    index = next
    const active = options.children[index]
    for (const row of options.children) row.setAttribute('aria-selected',row===active)
    if (active) {
      query.setAttribute('aria-activedescendant',active.id)
      active.scrollIntoView({block:'nearest'})
    } else query.removeAttribute('aria-activedescendant')
  }
  function suggest() {
    deleting = false
    help.classList.remove('danger')
    const text = query.value.trim()
    const lower = text.toLowerCase()
    choices = [...tags.keys()].filter(name=>name.toLowerCase().includes(lower)).sort((a,b)=>a.localeCompare(b))
    const exact = choices.findIndex(name=>name.toLowerCase()===lower)
    if (exact>0) choices.unshift(...choices.splice(exact,1))
    if (editing && text && exact<0) choices.push(text)
    if (!editing) {
      previewTags = text ? choices : null
      if (!text) choices.unshift('')
      applyTags()
    }
    options.replaceChildren(...choices.map((name,i)=>{
      const row = document.createElement('button')
      row.tabIndex = -1
      row.id = `tag-${i}`
      row.setAttribute('role','option')
      const checked = editing ? tags.get(name)?.has(id) : name===tagFilter
      row.textContent = !name ? 'All cards' : !tags.has(name) ? `Create “${name}”`
        : `${checked ? '✓ ' : ''}#${name}`
      row.onmousedown = e=>e.preventDefault()
      row.onclick = ()=>{if (!deleting) {highlight(i);choose()}}
      return row
    }))
    help.textContent = !choices.length ? (editing?'Type a name to create a tag':'No matching tags')
        : editing ? '↑↓ Select · ↵ Toggle or create · ⌘⌫ Delete everywhere · Esc Done' : '↑↓ Select · ↵ Apply · Esc Cancel'
    highlight(0)
  }
  function choose() {
    const name = choices[index]
    if (name===undefined) return
    if (!editing) {
      tagFilter = name
      picker.close()
      return
    }
    if (deleting) {
      setTag(name,null)
      if (tagFilter===name) tagFilter = ''
    } else {
      const ids = tags.get(name) || new Set()
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      setTag(name,ids)
    }
    applyTags()
    query.value = ''
    suggest()
    highlight(Math.max(0,choices.indexOf(name)))
    query.focus()
  }
  query.oninput = suggest
  picker.onkeydown = e=>{
    if (e.isComposing) return
    const name = choices[index]
    if (e.key==='Enter') {
      e.preventDefault()
      if (!e.repeat) choose()
    } else if (deleting) {
      if (e.key==='Escape') { e.preventDefault(); suggest() }
      else if (e.key!=='Tab') e.preventDefault()
    } else if (editing && e.metaKey && e.key==='Backspace' && tags.has(name)) {
      e.preventDefault()
      deleting = true
      help.classList.add('danger')
      help.textContent = `Delete “${name}” from all boards? ↵ Delete · Esc Cancel`
    } else if (choices.length && ['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault()
      highlight((index+(e.key==='ArrowUp'?-1:1)+choices.length)%choices.length)
    }
  }
  picker.onclick = e=>{
    if (e.target===picker && !picker.matches(':hover')) picker.close()
  }
  picker.onclose = ()=>{
    previewTags = null
    applyTags()
  }
  picker.showModal()
  suggest()
}
filterTags.onclick = ()=>{
  const expanded = document.querySelector('.big')
  if (expanded) cards.get(expanded.dataset.window).back()
  openTags()
}
function showHistory() {
  for (const el of lanes[2].querySelectorAll('.closed')) el.remove()
  for (const key of Object.keys(saved)) {
    if (!key.startsWith('closed:')) continue
    const id = key.slice(7)
    if (assignment(id)!==selected || !matchesTags(id)) continue
    const {name,group,at} = JSON.parse(saved[key])
    const row = document.createElement('div')
    row.className = 'card closed'
    row.dataset.rank = 0
    row.dataset.updated = at
    row.title = `${group} · Closed ${new Date(at).toLocaleString()}`
    const remove = document.createElement('button')
    remove.textContent = 'Dismiss'
    remove.onclick = ()=>{
      save(key,null)
      save(`board:${id}`,null)
      for (const [name,ids] of tags) if (ids.delete(id)) setTag(name,ids)
      row.remove()
      count()
    }
    row.append(remove,name)
    const labels = document.createElement('small')
    labels.textContent = tagsFor(id).map(name=>`#${name}`).join(' ')
    row.append(labels)
    lanes[2].append(row)
  }
  sortLane(lanes[2])
}
function count() {
  lanes.forEach(el => el.querySelector('span').textContent = el.querySelectorAll('.card:not([hidden])').length)
  const totals = boards.map(()=>0)
  for (const id of cards.keys()) totals[assignment(id)]++
  for (const key of Object.keys(saved)) if (key.startsWith('closed:')) totals[assignment(key.slice(7))]++
  totals.forEach((n,i)=>names.children[i].querySelector('span').textContent=n)
}
function selectBoard(index,restoreFocus=true) {
  if (selected!==index) tagFilter = ''
  selected = index
  save('selectedBoard',index)
  Array.from(names.children).forEach((button,i)=>button.setAttribute('aria-pressed',i===index))
  applyTags()
  names.children[index].scrollIntoView({inline:'nearest',block:'nearest'})
  window.scrollTo(0,0)
  if (restoreFocus) restoreSelection()
}
function addTab(name,index) {
  const button = document.createElement('button')
  button.textContent = name
  button.append(document.createElement('span'))
  button.onclick = ()=>selectBoard(index)
  button.ondragover = event=>{
    if (!event.dataTransfer.types.includes('application/x-rex-window')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    button.classList.add('over')
  }
  button.ondragleave = ()=>button.classList.remove('over')
  button.ondrop = event=>{
    event.preventDefault()
    button.classList.remove('over')
    const id = event.dataTransfer.getData('application/x-rex-window')
    if (!cards.has(id) || assignment(id)===index) return
    save(`board:${id}`,index)
    cards.get(id).filter()
    count()
  }
  names.append(button)
}
boards.forEach(addTab)
selectBoard(selected)
document.querySelector('#new').onclick = ()=>{ input.value=''; input.setCustomValidity(''); dialog.showModal() }
dialog.querySelector('button').onclick = ()=>dialog.close()
input.oninput = ()=>input.setCustomValidity('')
dialog.querySelector('form').onsubmit = event=>{
  event.preventDefault()
  const name = input.value.trim()
  if (!name || boards.some(b=>b.toLowerCase()===name.toLowerCase())) {
    input.setCustomValidity(name?'Board already exists':'Enter a board name')
    input.reportValidity()
    return
  }
  boards.push(name)
  save('boards',JSON.stringify(boards))
  addTab(name,boards.length-1)
  dialog.close()
  selectBoard(boards.length-1)
}
const peek = document.querySelector('#peek')
let peekTimer, peekWindow
function showPeek(card) {
  const id = card.dataset.window
  const text = peek.querySelector('pre')
  peekWindow = id
  peek.querySelector('b').textContent = card.querySelector('.title').textContent
  text.textContent = 'Loading…'
  peek.showModal()
  async function update() {
    try {
      const output = await board.peek(id)
      if (!peek.open || peekWindow!==id) return
      if (output!==text.textContent) {
        text.textContent = output
        text.scrollTop = text.scrollHeight
      }
      peekTimer = setTimeout(update,1000)
    } catch {
      if (peekWindow===id && text.textContent==='Loading…') text.textContent = 'Preview unavailable. Open the pane to view it.'
    }
  }
  update()
}
function endPeek() {
  peekWindow = null
  clearTimeout(peekTimer)
  peek.close()
}
window.addEventListener('keyup',e=>{if (peek.open && e.key===' ') {e.preventDefault();endPeek()}})
window.addEventListener('blur',()=>{if (peek.open) endPeek()})
peek.oncancel = endPeek
const hostButton = document.querySelector('#remote')
const tailnet = document.querySelector('#tailnet')
const hostForm = tailnet.querySelector('form')
let host = saved.tailnet || ''
function hostLabel() {
  hostButton.textContent = host ? new URL(host).hostname.split('.')[0] : 'Tailscale'
  hostButton.title = host || 'Connect a remote Rex server'
}
hostLabel()
hostButton.onclick = ()=>{
  hostForm.elements.address.value = host
  document.querySelector('#disconnect').hidden = !host
  tailnet.querySelector('.error').textContent = ''
  tailnet.showModal()
}
document.querySelector('#cancelHost').onclick = ()=>tailnet.close()
async function connect(address) {
  const submit = hostForm.querySelector('[type=submit]')
  if (submit.disabled) return
  submit.disabled = true
  try {
    host = await board.host(address)
    save('tailnet',host)
    hostLabel()
    tailnet.close()
    await refreshWindows()
  } catch(error) { tailnet.querySelector('.error').textContent = error.message }
  finally { submit.disabled = false }
}
hostForm.onsubmit = e=>{e.preventDefault();connect(hostForm.elements.address.value.trim())}
document.querySelector('#disconnect').onclick = ()=>connect('')
const newCard = document.querySelector('#newCard')
const connecting = document.querySelector('#connecting')
connecting.querySelector('button').onclick = ()=>connecting.requestClose()
const fields = newCard.querySelector('form').elements
const createButton = document.querySelector('#create')
createButton.onclick = ()=>openNewCard()
async function openNewCard(program) {
  const previous = document.activeElement.closest('.card')?.dataset.session || saved.lastSession
  const sessions = await board.sessions()
  fields.host.parentElement.hidden = !host
  fields.host.replaceChildren(new Option('Local',''))
  if (host) fields.host.add(new Option(new URL(host).hostname,host))
  fields.host.value = host
  fields.host.onchange = ()=>{
    const items = sessions.filter(s=>s.host===fields.host.value)
    fields.session.replaceChildren(...items.map(s=>new Option(s.label || s.session_id.slice(-8),s.session_id)),new Option('New session',''))
    if (items.some(s=>s.session_id===previous)) fields.session.value = previous
    fields.directory.value = ''
    fields.directory.placeholder = fields.host.value ? 'Absolute remote path or default' : 'Session default'
    document.querySelector('#browse').hidden = !!fields.host.value
  }
  fields.host.onchange()
  fields.label.value = ''
  if (program) fields.program.value = program
  newCard.querySelector('.error').textContent = ''
  newCard.showModal()
}
document.querySelector('#cancelCard').onclick = ()=>newCard.close()
document.querySelector('#browse').onclick = async()=>{
  const dir = await board.directory()
  if (dir) fields.directory.value = dir
}
newCard.querySelector('form').onsubmit = async e=>{
  e.preventDefault()
  const submit = newCard.querySelector('[type=submit]')
  if (submit.disabled) return
  submit.disabled = true
  const destination = selected
  const session = fields.session.value
  const group = session ? fields.session.selectedOptions[0].label : ''
  const label = fields.label.value
  connecting.querySelector('b').textContent = label.trim() || fields.program.value
  connecting.querySelector('span').textContent = `Connecting to ${fields.host.selectedOptions[0].label}…`
  newCard.close()
  document.querySelector('.big .expand')?.click()
  connecting.oncancel = null
  connecting.showModal()
  try {
    const {id,state} = await board.createWindow({session,group,host:fields.host.value,label,directory:fields.directory.value,omp:fields.program.value==='OMP'})
    save('lastSession',session)
    save(`board:${id}`,destination)
    if (connecting.open && tagFilter) { tagFilter = ''; applyTags() }
    if (state) {
      const existing = cards.get(id)
      existing?.filter()
      renderCard(state)
      if (existing) count()
      document.querySelector('#total').textContent = cards.size
    } else await refreshWindows()
    const card = cards.get(id)
    if (connecting.open && card) {
      connecting.oncancel = ()=>card.back()
      await card.expand(state)
    } else connecting.close()
  } catch(error) {
    if (!connecting.open) document.querySelector('.error').textContent = error.message
    else {
      connecting.close()
      newCard.querySelector('.error').textContent = error.message
      newCard.showModal()
    }
  } finally { submit.disabled = false }
}
document.addEventListener('keydown',e=>{
  if (e.isComposing || e.ctrlKey || e.altKey || e.shiftKey || document.querySelector('dialog[open]')) return
  if (!e.metaKey) {
    if (e.key==='Escape' && tagFilter && !document.querySelector('.big') && !e.target.matches('input,textarea,select')) {
      e.preventDefault()
      tagFilter = ''
      applyTags()
    }
    return
  }
  const key = e.key.toLowerCase()
  if (!['n','f','t','k'].includes(key)) return
  e.preventDefault()
  e.stopPropagation()
  if (e.repeat) return
  if (key==='k') openPalette()
  else if (key==='n') createButton.click()
  else if (key==='f') filterTags.click()
  else {
    const card = e.target.closest('.card[data-window]') || document.querySelector('.big')
    if (card) openTags(card.dataset.window)
  }
},true)
const palette = document.querySelector('#palette')
const search = palette.querySelector('input')
const results = document.querySelector('#results')
document.querySelector('#search').onclick = openPalette

function matchScore(text,word) {
  if (text===word) return 3
  if (text.includes(word)) return 2
  let pos = 0
  for (const letter of word) {
    pos = text.indexOf(letter,pos)
    if (pos<0) return 0
    pos += letter.length
  }
  return 1
}

function openPalette() {
  const expanded = document.querySelector('.big')
  const current = document.activeElement.closest('[data-window]') || expanded
  const entries = [...document.querySelectorAll('.card[data-window]')].map(card=>{
    const id = card.dataset.window
    const {name,group,host} = cards.get(id)
    const lane = lanes.indexOf(card.parentElement)
    const boardName = boards[assignment(id)]
    const labels = tagsFor(id).map(tag=>'#'+tag.toLowerCase())
    return {id,name,host:host?'remote':'local',lane,labels,visited:Number(card.dataset.visited || 0),
      detail:`${boardName} · ${group}`,fields:[name,group,card.dataset.session,boardName,...labels]}
  }).sort((a,b)=>b.visited-a.visited)

  function locate(id,only) {
    const card = cards.get(id)
    if (!card) { document.querySelector('.error').textContent = 'This card has closed.'; return }
    if (!matchesTags(id)) tagFilter = ''
    selectBoard(assignment(id))
    card.back()
    if (!only) card.open(undefined,true)
  }
  const next = entries.find(e=>e.lane===1 && e.id!==current?.dataset.window) || entries.find(e=>e.lane===1)
  const switchBoard = {name:'Switch board'}
  const commands = [{name:'New OMP card',run:()=>openNewCard('OMP')},switchBoard]
  if (next) commands.push({name:'Next agent needing input',run:()=>locate(next.id,false)})
  const destinations = boards.map((name,index)=>({name:`Switch board: ${name}`,run:()=>selectBoard(index)}))
  let index, matches
  function highlight(next) {
    const rows = results.children
    rows[index]?.setAttribute('aria-selected','false')
    if (!rows.length) {search.removeAttribute('aria-activedescendant');return}
    index = (next+rows.length)%rows.length
    rows[index].setAttribute('aria-selected','true')
    search.setAttribute('aria-activedescendant',rows[index].id)
    rows[index].scrollIntoView({block:'nearest'})
  }
  function choose(item,only) {
    if (item===switchBoard) {
      search.value = '>switch board '
      suggest()
      search.focus()
      return
    }
    palette.close()
    if (expanded && expanded.dataset.window!==item.id) cards.get(expanded.dataset.window)?.back()
    if (item.id) locate(item.id,only)
    else item.run()
  }
  function suggest() {
    const text = search.value.trimStart().toLowerCase()
    const words = text.replace(/^>/,'').trim().split(/\s+/).filter(Boolean)
    matches = []
    const choices = text.startsWith('>switch board ') ? destinations
      : text.startsWith('>') ? [...commands,...destinations]
      : text ? [...entries,...commands,...destinations]
      : [...entries.slice(0,5),...commands,...entries.slice(5),...destinations]
    for (const item of choices) {
      const fields = (item.fields || [item.name]).map(s=>s.toLowerCase())
      let score = 0
      for (const word of words) {
        const value = word==='!' ? Number(item.lane===1)
          : word.startsWith('@') ? Number(item.host===word.slice(1))
          : word.startsWith('#') ? Number(item.labels?.some(tag=>tag.startsWith(word)))
          : Math.max(...fields.map(field=>matchScore(field,word)))
        if (!value) {score=-1;break}
        score += value
      }
      if (score>=0) matches.push({item,score})
    }
    matches.sort((a,b)=>b.score-a.score)
    results.replaceChildren(...matches.map(({item},i)=>{
      const row = document.createElement('button')
      row.tabIndex = -1
      row.id = `result-${i}`
      row.setAttribute('role','option')
      const info = document.createElement('div')
      const name = document.createElement('b')
      name.textContent = item.name
      info.append(name)
      row.append(info)
      if (item.id) {
        const detail = document.createElement('span')
        detail.textContent = item.detail
        info.append(detail)
        const badge = document.createElement('small')
        badge.className = 'hostBadge'
        badge.classList.toggle('remote',item.host==='remote')
        badge.textContent = item.host==='remote'?'Remote':'Local'
        row.append(badge,['Working','Needs me','Done'][item.lane])
      }
      row.onmousedown = e=>e.preventDefault()
      row.onclick = e=>choose(item,e.shiftKey)
      return row
    }))
    highlight(0)
    if (!matches.length) results.textContent = 'No matches'
  }
  search.onkeydown = e=>{
    if (e.isComposing) return
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault()
      highlight(index+(e.key==='ArrowDown'?1:-1))
    } else if (e.key==='Enter' && matches[index]) {
      e.preventDefault()
      choose(matches[index].item,e.shiftKey)
    }
  }
  search.value = ''
  search.oninput = suggest
  palette.showModal()
  suggest()
}
const priority = ['blocked','error','working','done']
const summarize = states => priority.find(s=>states.includes(s)) || 'idle'
function rank(tab) {
  const state = summarize(tab.states)
  return state==='blocked'||state==='error' ? 0 : state==='done' ? 1 : state==='working' ? 2 : 3
}
function sortLane(lane) {
  const items = [...lane.querySelectorAll('.card')]
  items.sort((a,b)=>a.dataset.rank-b.dataset.rank || b.dataset.updated-a.dataset.updated)
  items.forEach((item,index)=>item.style.order=index+1)
}
const terminals = new Map()
// Insertion order tracks last use. Bound hidden buffers as well as pane count.
const parked = new Map()
// xterm stores three 32-bit words per cell; the image addon reports decimal MB.
const cacheBytes = ({terminal,images})=>terminal.buffer.normal.length * terminal.cols * 12 + images.storageUsage * 1e6
function trimCache() {
  let bytes = 0
  for (const viewer of parked.values()) bytes += cacheBytes(viewer)
  while (parked.size>6 || bytes>64*1024*1024) {
    const oldest = parked.values().next().value
    bytes -= cacheBytes(oldest)
    oldest.release()
  }
}
function age(el) {
  const minutes = Math.max(0, Math.floor((Date.now()-Number(el.dataset.since))/60000))
  el.textContent = minutes<1?'Just now':minutes<60?`${minutes}m ago`:minutes<1440?`${Math.floor(minutes/60)}h ago`:`${Math.floor(minutes/1440)}d ago`
}
setInterval(()=>document.querySelectorAll('time[data-since]').forEach(age),30000)
document.addEventListener('keydown',e=>{
  if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || document.querySelector('dialog[open]') || e.target.matches('input,textarea,select')) return
  const expanded = document.querySelector('.big')
  if (expanded) {
    if (e.key==='Escape') cards.get(expanded.dataset.window).back()
    return
  }
  if (!e.key.startsWith('Arrow')) return
  const current = e.target.closest('.card')
  const columns = lanes.map(visibleCards)
  const across = e.key==='ArrowLeft'||e.key==='ArrowRight'
  const step = e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1
  const col = columns.findIndex(items=>items.includes(current))
  let next
  if (col<0) next = columns.find(items=>items.length)?.[0]
  else if (across) {
    const top = current.getBoundingClientRect().top
    const distance = el=>Math.abs(el.getBoundingClientRect().top-top)
    for (let i=col+step;columns[i];i+=step) {
      if (columns[i].length) {next = columns[i].sort((a,b)=>distance(a)-distance(b))[0];break}
    }
  } else next = columns[col][columns[col].indexOf(current)+step]
  e.preventDefault()
  if (next) {
    next.querySelector('.title').focus({preventScroll:true})
    next.scrollIntoView({block:'nearest'})
  }
})
let shortcutBatch
async function queueShortcut(keys,action,pane) {
  if (shortcutBatch) {
    shortcutBatch.actions.push(action)
    return
  }
  const batch = {keys,actions:[]}
  shortcutBatch = batch
  try {
    do {
      const focused = await batch.keys.run(batch,action,pane)
      if (shortcutBatch!==batch) break
      if (!focused) {
        batch.keys.reset()
        break
      }
      if (!batch.actions.length) break
      action = batch.actions.shift()
      pane = batch.keys.active()
    } while (pane)
  } catch (error) {
    if (shortcutBatch===batch) {
      batch.keys.reset()
      batch.keys.error(error)
    }
  } finally {
    if (shortcutBatch===batch) shortcutBatch = undefined
  }
}
document.addEventListener('keydown',event=>{
  const batch = shortcutBatch
  if (!batch || batch.keys.key(event,batch.keys.active(),true)) return
  event.preventDefault()
  event.stopPropagation()
},true)
for (const type of ['beforeinput','paste']) {
  document.addEventListener(type,event=>{
    if (!shortcutBatch?.keys.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
  },true)
}
document.addEventListener('focusin',event=>{
  if (shortcutBatch && !shortcutBatch.keys.contains(event.target)) shortcutBatch.keys.cancel()
})
window.addEventListener('blur',()=>shortcutBatch?.keys.cancel())
function create({id,name,session,host}) {
  let rexName = name
  const card = document.querySelector('template').content.firstElementChild.cloneNode(true)
  card.dataset.window = id
  card.dataset.session = session
  const $ = selector => card.querySelector(selector)
  const badge = $('.hostBadge')
  badge.textContent = host ? 'Remote' : 'Local'
  badge.classList.toggle('remote',!!host)
  const hostname = host && new URL(host).hostname
  badge.title = hostname || 'This Mac'
  let group
  const title = $('.title'), expand = $('.expand'), screen = $('.screen')
  let term, active, tabs, opened = false
  let pendingPane, pendingSplit
  let opening
  const viewers = new Map()
  const editor = $('.rename')
  const clock = $('time')
  let clickTimer
  function rename() {
    clearTimeout(clickTimer)
    editor.value = name
    title.hidden = true
    editor.hidden = false
    editor.select()
    editor.focus()
  }
  function endRename() {
    editor.hidden = true
    title.hidden = false
  }
  editor.onblur = endRename
  editor.onkeydown = async e=>{
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key==='Escape') { endRename(); title.focus(); return }
    if (e.key!=='Enter' || !editor.value.trim()) return
    e.preventDefault()
    try {
      rexName = await board.rename(id,editor.value)
      endRename()
      render({active,tabs})
      title.focus()
    } catch(error) { $('.error').textContent = error.message }
  }
  title.ondblclick = rename
  title.onkeydown = e=>{
    if (e.key===' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      if (!e.repeat) showPeek(card)
      return
    }
    if (e.key==='F2' || e.key==='Enter') {
      e.preventDefault()
      if (e.key==='F2') rename()
      else open(undefined,true)
    }
  }
  const hint = $('.shortcut')
  let prefix = false, confirmation
  function resetKeys() {
    prefix = false
    confirmation = null
    hint.textContent = ''
  }
  function beginSplit(action,pane) {
    if (!host || !card.classList.contains('big') || (action!=='right' && action!=='below')) return
    const tab = tabs.find(t=>t.id===pane)
    if (!tab) return
    const {rect} = tab
    const [x,y,w,h] = rect
    const el = document.createElement('div')
    el.className = 'splitPending'
    // Cover just the new half until Rex supplies actual geometry. Do not resize
    // the live terminal based on a guess.
    placePane(el,action==='right' ? [x+w/2,y,w/2,h] : [x,y+h/2,w,h/2])
    showConnecting(el)
    screen.append(el)
    function clear() {
      if (pendingSplit?.el!==el) return
      pendingSplit = undefined
      el.remove()
    }
    pendingSplit = {el,pane,rect,clear}
    return clear
  }
  function armPrefix() {
    prefix = true
    hint.textContent = 'Ctrl+B   % Right   " Below   Arrows / o Pane   n / p / 1–9 Window   x Kill pane   & Kill window'
  }
  function ownsBatch() {
    return shortcutBatch?.keys===keys
  }
  function cancelKeys() {
    resetKeys()
    pendingSplit?.clear()
    if (ownsBatch()) shortcutBatch = undefined
  }
  function hasPane(pane) {
    return opened && card.isConnected && !card.hidden && active===pane && !!term
  }
  async function shortcut(batch,action,pane) {
    if (!hasPane(pane)) return false
    opening = undefined
    const clearSplit = beginSplit(action,pane)
    const {target,state} = await board.shortcut(id,pane,action).finally(clearSplit)
    if (shortcutBatch!==batch) return false
    if (target && target!==id) {
      if (!cards.has(target)) await refreshWindows({restoreFocus:false})
      if (shortcutBatch!==batch) return false
      const next = cards.get(target)
      if (!next) throw Error('Window no longer available')
      const big = card.classList.contains('big')
      const armed = prefix
      // Transfer ownership before close() cancels this card's shortcuts.
      batch.keys = next.keys
      close()
      if (assignment(target)!==selected) selectBoard(assignment(target),false)
      else if (!matchesTags(target)) { tagFilter = ''; applyTags() }
      if (armed) next.keys.arm()
      return await next.open(undefined,big) && shortcutBatch===batch
    }
    if (!state && !target) {
      resetKeys()
      await refreshWindows()
      return false
    }
    if (state && card.isConnected) render(state)
    return keys.focus()
  }
  function backquote(event) {
    return !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing &&
      (event.altKey ? event.code==='Backquote' : event.key==='`')
  }
  // Intercept keys before xterm encodes them for the pane.
  function prefixKey(event,block,pending=false) {
    const key = event.key
    const start = event.ctrlKey && !event.metaKey && !event.altKey && key.toLowerCase()==='b'
    if (!start && !prefix && !confirmation && !pending) return false
    if (['Shift','Control','Meta','Alt'].includes(key)) return false
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || event.isComposing) return true
    if (pending && backquote(event) && !event.altKey) {
      close()
      title.focus()
    } else if (pending && key==='Escape') {
      shortcutBatch.actions.length = 0
      resetKeys()
    } else if (confirmation) {
      const {action,pane} = confirmation
      resetKeys()
      if (key.toLowerCase()==='y' && hasPane(pane)) queueShortcut(keys,action,pane)
    } else if (!prefix) {
      if (start) armPrefix()
    } else {
      resetKeys()
      if (key==='%' || key==='"') queueShortcut(keys,key==='%'?'right':'below',block)
      else if (/^[onp0-9]$/.test(key) || key.startsWith('Arrow')) queueShortcut(keys,key,block)
      else if (key==='d') {close();title.focus()}
      else if (!pending) {
        if (start) board.input(block,'\x02\x02')
        else if (key==='x' || key==='&') {
          const action = key==='x'?'pane':'window'
          confirmation = {action,pane:block}
          const target = action==='pane' ? tabs.find(t=>t.id===block)?.name : `window “${name}” and all its panes`
          hint.textContent = `Kill ${target}? This ends running programs. (y/n)`
        } else if (key==='?') board.input(block,'\x02?')
      } else if (start) armPrefix()
    }
    return true
  }
  const keys = {
    active:()=>active, contains:node=>screen.contains(node), key:prefixKey, run:shortcut,
    reset:resetKeys, cancel:cancelKeys, arm:armPrefix, error:error=>{ $('.error').textContent = error.message },
    focus() {
      if (!hasPane(active)) return false
      term.focus()
      return document.activeElement===term.textarea
    }
  }
  for (const handle of [$('.group'),$('section')]) {
    handle.draggable = true
    handle.ondragstart = event=>{
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-rex-window',id)
      event.dataTransfer.setDragImage(card,14,14)
    }
  }
  const tagButton = $('.tags')
  tagButton.onclick = ()=>openTags(id)
  function filter() {
    const labels = tagsFor(id).map(name=>`#${name}`).join(' ')
    tagButton.textContent = labels || 'Tags'
    tagButton.title = labels || 'Edit tags'
    tagButton.toggleAttribute('data-assigned',!!labels)
    card.hidden = assignment(id)!==selected || !matchesTags(id)
    if (card.hidden && term) close()
  }
  filter()
  const reply = $('.reply'), form = $('.composer'), message = $('textarea'), target = $('select')
  const drafts = new Map()
  let recipient, sending = false
  function choose(tab) {
    recipient = {id:tab.id,pid:tab.pid}
    target.value = tab.id
    message.value = drafts.get(tab.id) || ''
    $('.error').textContent = ''
    message.focus()
  }
  function compose() {
    const eligible = tabs.filter(t=>t.pid)
    if (!eligible.length || term || sending) return
    if (!form.hidden) return message.focus()
    target.replaceChildren(...eligible.map(t=>new Option(t.name,t.id)))
    form.hidden = false
    reply.hidden = true
    choose(eligible.find(t=>t.states.includes('blocked')) || eligible.find(t=>t.id===active) || eligible[0])
  }
  function cancel() {
    if (sending) return
    form.hidden = true
    reply.hidden = !tabs.some(t=>t.pid)
    $('.error').textContent = ''
    title.focus({preventScroll:true})
  }
  message.oninput = ()=>{
    drafts.set(recipient.id,message.value)
    $('.error').textContent = ''
  }
  target.onchange = ()=>{
    const tab = tabs.find(t=>t.id===target.value)
    if (tab) choose(tab)
  }
  reply.onclick = compose
  form.querySelector('button').onclick = cancel
  card.addEventListener('keydown',e=>{
    if (term || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key==='Escape' && !form.hidden) cancel()
    else if (e.target===message && e.key==='Enter' && !e.shiftKey) {
      e.preventDefault()
      form.requestSubmit()
    } else if (form.hidden && e.key.toLowerCase()==='r') {
      e.preventDefault()
      compose()
    }
  })
  form.onsubmit = async e=>{
    e.preventDefault()
    if (sending || !message.value.trim()) return
    sending = true
    for (const el of form.elements) el.disabled = true
    try {
      await board.reply(id,recipient.id,recipient.pid,message.value)
      drafts.delete(recipient.id)
      message.value = ''
    } catch(error) { $('.error').textContent = error.message.replace(/^Error invoking remote method 'reply': Error: /,'') }
    finally {
      sending = false
      for (const el of form.elements) el.disabled = false
      if (!message.value) cancel()
      else message.focus()
    }
  }
  const doneKey = `done:${id}`
  const finish = $('.finish')
  function markDone() {
    clearTimeout(clickTimer)
    if (finish.disabled || confirmationDialog.open) return
    const group = $('.group').textContent
    confirmationDialog.querySelector('p').textContent = `${group} · ${name}`
    confirmationDialog.returnValue = ''
    confirmationDialog.onclose = async()=>{
      if (confirmationDialog.returnValue!=='close' || !card.isConnected) return
      finish.disabled = true
      try {
        await board.finish(id,session)
      } catch(error) {
        finish.disabled = false
        $('.error').textContent = error.message
        return
      }
      save(`closed:${id}`,JSON.stringify({name,group,at:Date.now()}))
      save(doneKey,null)
      cards.get(id)?.remove()
      cards.delete(id)
      restoreSelection()
      showHistory()
      count()
      await refreshWindows()
    }
    confirmationDialog.showModal()
  }
  finish.onclick = () => {
    if (!saved[doneKey]) return markDone()
    save(doneKey,null)
    render({active,tabs})
  }
  card.addEventListener('keydown',e=>{
    if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.key.toLowerCase()!=='d') return
    if (!screen.contains(e.target) && e.target.matches('input,textarea,select')) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) markDone()
  },true)
  function render(state) {
    active = state.active
    tabs = state.tabs
    if (opened) syncPanes()
    const finished = Math.max(0,...tabs.map(t=>t.finished))
    if (finished && summarize(tabs.flatMap(t=>t.states))==='done') {
      clock.dataset.since = finished
      clock.title = `Finished ${new Date(finished).toLocaleString()}`
      age(clock)
    } else {
      delete clock.dataset.since
      clock.textContent = clock.title = ''
    }
    if (state.name) rexName = state.name
    name = rexName
    if (rexName===`Window ${id.slice(-8)}`) {
      name = tabs.find(t=>t.id===active)?.ompTitle || tabs.find(t=>t.ompTitle)?.ompTitle || rexName
    }
    if (state.group) {
      group = hostname ? `${hostname} · ${state.group}` : state.group
      $('.group').textContent = group
    }
    const done = saved[doneKey]
    finish.textContent = done ? 'Reopen' : 'Mark done'
    if (done) finish.removeAttribute('aria-keyshortcuts')
    else finish.setAttribute('aria-keyshortcuts','Meta+D')
    const ordered = [...tabs].sort((a,b)=>rank(a)-rank(b) || b.updated-a.updated)
    const lead = ordered[0]
    card.dataset.rank = lead ? rank(lead) : 3
    card.dataset.updated = lead?.updated || 0
    const source = ordered.find(t=>t.lines.length)
    $('.preview').replaceChildren(...(source?.lines || []).map(line=>{
      const row = document.createElement('div')
      row.textContent = line
      row.title = `${source.name}: ${line}`
      return row
    }))
    reply.hidden = !form.hidden || !tabs.some(t=>t.pid)
    const working = summarize(tabs.flatMap(t=>t.states)) === 'working'
    const lane = lanes[done ? 2 : working ? 0 : 1]
    if (card.parentNode !== lane) {
      const focused = card.contains(document.activeElement) &&
        (!ownsBatch() || document.activeElement===term?.textarea) ? document.activeElement : null
      lane.append(card)
      focused?.focus({preventScroll:true})
      count()
    }
    sortLane(lane)
    title.textContent = `${term?'▾':'▸'}  ${name}`
    title.title = 'Hold Space to peek · Enter to expand · Double-click or F2 to rename'
    $('span').textContent = tabs.length
    if (form.hidden) $('.error').textContent = state.error || ''
    $('.tabs').replaceChildren(...tabs.map(tab => {
      const button = document.createElement('button')
      const status = summarize(tab.states)
      const seen = `seen:${tab.id}`
      if (saved[seen]===undefined || (term && tab.id===active)) save(seen,tab.response)
      if (tab.response>Number(saved[seen])) {
        button.classList.add('unread')
        button.setAttribute('aria-description','Unread response')
      }
      button.dataset.state = status
      button.textContent = status==='idle' ? tab.name : `${tab.name} · ${status==='done' ? 'finished' : status}`
      button.title = button.textContent
      button.setAttribute('aria-pressed',tab.id===active)
      button.onclick = () => open(tab.id)
      return button
    }))
    const current = $('[aria-pressed=true]')
    if (current) $('.tabs').scrollLeft = current.offsetLeft - $('.tabs').firstChild.offsetLeft
  }
  function size(big) {
    if (!big) pendingSplit?.clear()
    if (!ownsBatch()) resetKeys()
    card.classList.toggle('big',big)
    expand.textContent = big?'Restore':'⤢'
    expand.title = big?'Restore':'Expand'
  }
  function removePane(block) {
    if (pendingSplit?.pane===block) pendingSplit.clear()
    if (pendingPane===block) {
      pendingPane = undefined
      connecting.close()
    }
    const viewer = viewers.get(block)
    parked.delete(block)
    board.detach(block)
    terminals.delete(block)
    viewers.delete(block)
    viewer.observer.disconnect()
    viewer.terminal.dispose()
    viewer.el.remove()
  }
  function close(dispose=false) {
    cancelKeys()
    opening = undefined
    opened = false
    if (pendingPane) {
      pendingPane = undefined
      connecting.close()
    }
    for (const [block,viewer] of viewers) {
      if (dispose) { removePane(block); continue }
      if (parked.has(block)) continue
      viewer.observer.disconnect()
      viewer.el.remove()
      parked.set(block,viewer)
      trimCache()
    }
    term = null
    size(false)
    render({active,tabs})
  }
  function placePane(el,[x,y,w,h]) {
    Object.assign(el.style,{left:`${100*x}%`,top:`${100*y}%`,width:`${100*w}%`,height:`${100*h}%`})
  }
  function showConnecting(el) {
    const status = document.createElement('span')
    status.className = 'paneStatus'
    status.setAttribute('role','status')
    status.textContent = 'Connecting…'
    el.append(status)
    return status
  }
  function mountPane(block) {
    const el = document.createElement('div')
    el.className = 'pane'
    el.dataset.block = block
    screen.append(el)
    const openLink = (_,url)=>board.openLink(url).catch(e=>{ $('.error').textContent = e.message })
    const terminal = new Terminal({scrollback:10000,scrollOnEraseInDisplay:false,fontFamily:'Menlo, monospace',fontSize:12,theme:{background:'#0a0b0d',cursor:'#adb4ff'},linkHandler:{activate:openLink}})
    terminal.loadAddon(new WebLinksAddon(openLink))
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    const latest = document.createElement('button')
    latest.className = 'latest'
    latest.textContent = '↓ Latest'
    latest.hidden = true
    latest.onclick = ()=>{terminal.scrollToBottom();terminal.focus()}
    el.append(latest)
    const observer = new ResizeObserver(()=>{
      const buffer = terminal.buffer.active
      const atBottom = buffer.viewportY===buffer.baseY
      const anchor = !atBottom && terminal.registerMarker(buffer.viewportY-buffer.baseY-buffer.cursorY)
      fit.fit()
      if (atBottom) terminal.scrollToBottom()
      else if (anchor) {
        if (!anchor.isDisposed) terminal.scrollToLine(anchor.line)
        anchor.dispose()
      }
    })
    const images = new ImageAddon({storageLimit:32,enableSizeReports:false})
    const viewer = {terminal,observer,el,fit,images,release:()=>removePane(block)}
    let more = true, loading = false
    el.setAttribute('aria-busy','true')
    const status = host ? showConnecting(el) : undefined
    async function loadOlder() {
      const buffer = terminal.buffer.active
      if (!more || loading || !el.isConnected || buffer.type!=='normal' ||
          buffer.baseY>=terminal.options.scrollback || terminal.hasSelection()) return
      loading = true
      let parser
      try {
        const page = await board.history(id,block)
        if (!page) {more=false;return}
        // Decode VT offscreen. Insert only history cells, never replay old
        // cursor/mode commands into the live terminal or forward replies.
        parser = new Terminal({cols:page.cols,rows:2,scrollback:terminal.options.scrollback})
        await new Promise(resolve=>parser.write(page.text,resolve))
        if (viewers.get(block)!==viewer || terminal.buffer.active.type!=='normal') return
        if (parser.cols!==terminal.cols) parser.resize(terminal.cols,2)
        // xterm has no public prepend API. Its pinned circular list updates
        // markers on insertion; scroll by the same amount to anchor the reader.
        const source = parser._core.buffer
        const target = terminal._core.buffer
        const length = source.ybase+source.y
        const count = Math.min(length,terminal.options.scrollback-target.ybase)
        more = page.more && count===length
        if (count<=0) return
        const lines = Array.from({length:count},(_,i)=>source.lines.get(length-count+i))
        target.lines.splice(0,0,...lines)
        target.ybase += count
        terminal._core._bufferService.scrollLines(count)
        terminal.refresh(0,terminal.rows-1)
      } catch {
        if (el.isConnected) $('.error').textContent = 'Older history unavailable. Live terminal still connected.'
      } finally {
        parser?.dispose()
        loading = false
      }
    }
    let alternate = false
    terminal.buffer.onBufferChange(buffer=>{
      // RIS also activates a blank normal buffer before the snapshot is parsed.
      if (alternate && buffer.type==='normal' && !buffer.baseY) loadOlder()
      alternate = buffer.type==='alternate'
    })
    terminal.onScroll(y=>{
      const buffer = terminal.buffer.active
      latest.hidden = buffer.type!=='normal' || y>=buffer.baseY
      if (!latest.hidden && y<=terminal.rows*2 && !el.hasAttribute('aria-busy')) loadOlder()
    })
    el.addEventListener('wheel',event=>{
      if (event.deltaY<0 && !terminal.buffer.active.viewportY && terminal.modes.mouseTrackingMode==='none') loadOlder()
    },{passive:true})
    viewers.set(block,viewer)
    terminals.set(block,data=>{
      if (data===null) {
        removePane(block)
        if (opened) {
          if (!viewers.size) close()
          $('.error').textContent = 'Pane disconnected. Select its tab to reconnect.'
        }
      } else if (el.hasAttribute('aria-busy')) {
        if (!data) return
        terminal.write(data,()=>{
          if (el.hasAttribute('aria-busy')) {
            terminal.scrollToBottom()
            el.removeAttribute('aria-busy')
            status?.remove()
            if (pendingPane===block) {
              pendingPane = undefined
              connecting.close()
              terminal.focus()
            }
            if (parked.has(block)) trimCache()
          }
        })
      } else if (parked.has(block)) terminal.write(data,trimCache)
      else terminal.write(data)
    })
    terminal.open(el)
    terminal.loadAddon(images)
    terminal.onResize(({cols,rows})=>board.resize(block,cols,rows))
    terminal.onData(data=>board.input(block,data))
    terminal.textarea.addEventListener('blur',()=>{
      if (!ownsBatch()) resetKeys()
    })
    terminal.textarea.addEventListener('focus',()=>{
      if (active===block) return
      cancelKeys()
      active = block
      term = terminal
      render({active,tabs})
      board.focusPane(id,block).catch(error=>{ $('.error').textContent = error.message })
    })
    terminal.attachCustomKeyEventHandler(event=>{
      if (shortcutBatch) return false
      if (event.type!=='keydown') return true
      if (prefixKey(event,block)) return false
      if (event.shiftKey && event.key==='PageUp' && !terminal.buffer.active.viewportY && more) {
        event.preventDefault()
        loadOlder().then(()=>{
          if (el.isConnected && !terminal.buffer.active.viewportY) terminal.scrollPages(-1)
        })
        return false
      }
      if (event.shiftKey && event.key==='End') {
        event.preventDefault()
        terminal.scrollToBottom()
        return false
      }
      if (backquote(event)) {
        event.preventDefault()
        if (event.altKey) board.input(block,'`')
        else queueMicrotask(()=>{ close(); title.focus() })
        return false
      }
      if (event.altKey || !(event.metaKey || (event.ctrlKey && event.shiftKey))) return true
      const key = event.key.toLowerCase()
      if (key!=='c' && key!=='v') return true
      event.preventDefault()
      if (key==='c') {
        if (terminal.hasSelection()) board.copy(terminal.getSelection())
      } else {
        resetKeys()
        board.paste(block).catch(error=>{ $('.error').textContent = error.message })
      }
      return false
    })
    return viewer
  }
  function syncPanes() {
    const layer = tabs.find(t=>t.id===active)?.layer
    const visible = tabs.filter(t=>t.layer===layer)
    if (pendingSplit) {
      const {pane,rect,clear} = pendingSplit
      if (!visible.find(t=>t.id===pane)?.rect.every((v,i)=>v===rect[i])) clear()
    }
    for (const block of viewers.keys()) if (!visible.some(t=>t.id===block)) removePane(block)
    for (const tab of visible) {
      const existing = viewers.get(tab.id)
      const {terminal,el,observer,fit} = existing || mountPane(tab.id)
      placePane(el,tab.rect)
      if (!existing || parked.delete(tab.id)) {
        if (existing) {
          screen.append(el)
        }
        fit.fit()
        if (existing) {
          // Reparenting resets the DOM scroll position. Let xterm consume
          // that scroll event before pinning the newly fitted grid to the tail.
          requestAnimationFrame(()=>{
            if (!el.isConnected) return
            terminal.scrollToBottom()
            terminal.refresh(0,terminal.rows-1)
          })
        } else board.attach(id,tab.id,terminal.cols,terminal.rows)
        observer.observe(el)
      }
    }
    term = viewers.get(active)?.terminal
    if (!term) { opened = false; size(false) }
  }
  async function open(block,big=false,initialState) {
    const batch = ownsBatch() ? shortcutBatch : undefined
    const request = Symbol()
    opening = request
    try {
      // Show cached panes while Rex checks focus and layout. Only a known
      // single pane can start without a cached terminal.
      if (host && !initialState && block===undefined && card.isConnected && !card.hidden) {
        const selected = tabs.find(t=>t.id===active)
        if (selected && (tabs.length===1 || tabs.every(t=>t.layer!==selected.layer || viewers.has(t.id)))) {
          if (big) size(true)
          opened = true
          render({active,tabs})
          term.focus()
          const state = await board.change(id)
          if (opening!==request || !opened || (batch && shortcutBatch!==batch)) return
          const focused = screen.contains(document.activeElement)
          render(state)
          if (focused) term?.focus()
          return document.activeElement===term?.textarea
        }
      }
      const state = initialState ?? await board.change(id,block)
      if (opening!==request || (batch && shortcutBatch!==batch)) return
      if (!card.isConnected || card.hidden) return
      if (!state.tabs.some(t=>t.id===state.active)) throw Error('Select a terminal pane.')
      if (big) size(true)
      opened = true
      render(state)
      if (!initialState) return keys.focus()
    } catch(e) {
      if (opening===request) $('.error').textContent = e.message
    }
  }
  async function expandNew(state) {
    await open(undefined,true,state)
    if (!connecting.open) return
    if (term && viewers.get(active).el.hasAttribute('aria-busy')) pendingPane = active
    else {
      connecting.close()
      term?.focus()
    }
  }
  title.onclick = e=>{
    clearTimeout(clickTimer)
    if (e.detail<2) clickTimer = setTimeout(()=>term ? close() : open(),280)
  }
  $('.add').onclick = () => open(null)
  expand.onclick = () => card.classList.contains('big') ? size(false) : open(undefined,true)
  return {host,keys,get name(){return name},get group(){return group},
    render,filter,open,expand:expandNew,back(){close();title.focus()},remove(){rememberNeighbor(card);close(true);card.remove()},
    update(block,info) {
      const tab = tabs.find(t=>t.id===block)
      if (tab && (!info.updated || info.updated>=tab.updated)) {
        Object.assign(tab,info,{response:Math.max(tab.response,info.response)})
        render({active,tabs})
      }
    }}
}
board.output((block,data)=>terminals.get(block)?.(data))
const changes = new Map()
board.status((block,states)=>{
  if (refresh.disabled) changes.set(block,states)
  for (const card of cards.values()) card.update(block,states)
})
board.refresh(()=>refresh.click())
const refresh = document.querySelector('#refresh')
function renderCard(state) {
  for (const tab of state.tabs) if (changes.has(tab.id)) Object.assign(tab,changes.get(tab.id))
  if (!cards.has(state.id)) cards.set(state.id,create(state))
  cards.get(state.id).render(state)
}
let refreshId = 0
async function refreshWindows({restoreFocus=true} = {}) {
  const request = ++refreshId
  refresh.disabled = true
  try {
    let result = await board.list()
    while (!result && request===refreshId) result = await board.list()
    if (request!==refreshId) return
    const {items,warning} = result
    const previous = saved[selectionKey()]
    const initial = !cards.size
    for (const [id,card] of cards) if (!items.some(s=>s.id===id)) {card.remove();cards.delete(id)}
    for (const state of items) renderCard(state)
    if (restoreFocus && (initial || previous!==saved[selectionKey()])) restoreSelection()
    document.querySelector('#total').textContent = items.length
    document.querySelector('.error').textContent = warning
    count()
  } catch(e) { document.querySelector('.error').textContent = e.message }
  finally {
    if (request===refreshId) { changes.clear(); refresh.disabled = false }
  }
}
refresh.onclick = refreshWindows
if (host) board.host(host).then(refreshWindows).catch(async error=>{
  await refreshWindows()
  document.querySelector('.error').textContent = error.message
})
else refresh.click()
