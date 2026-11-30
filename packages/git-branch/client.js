window.__ModuleLoader__.load({
  id: 'dsh-asuta-git-branch',
  factory(require) {
    const React = require('react'), h = React.createElement
    const { createPortal } = require('react-dom')
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React
    const ui = require('@deepseek-ai/dsh-client-ui-primitives')
    const SLOT = 'conversation.input.left', ID = 'asuta-git-branch'
    const updates = new EventTarget()
    const words = {
      zh: { picker: '分支', local: '本地分支', remote: '远程分支', search: '搜索分支', refresh: '提取',
        loading: '正在读取分支…', refreshing: '正在刷新远端…', working: '正在处理…', empty: '没有匹配的分支',
        current: '当前分支', actions: '分支操作', cancel: '取消', name: '新分支名称', retry: '重新读取',
        switch: '签出', create: '新建', 'create-switch': '新建并检出', rename: '重命名分支', delete: '删除分支', copy: '复制分支',
        confirm: '确认', detached: '分离 HEAD', locate: '定位当前分支', expand: '全部展开', collapse: '全部折叠', noBranches: '暂无分支',
        createAsk: branch => '从 ' + branch + ' 新建分支', renameAsk: branch => '重命名 ' + branch,
        deleteAsk: branch => '是否删除分支 ' + branch + '？未合并的分支会被拒绝。',
        copied: '已复制分支名。', clipboardError: '无法复制，请检查剪贴板权限。', updated: '分支操作已完成。',
        fetched: '已刷新远端分支。', readOnly: '当前对话为只读模式。', error: '无法读取或操作 Git 分支。',
        outsideWorkspace: '检出目录或 Git 元数据不在当前对话的可写范围内。',
        localName: '本地分支名称', trackingConflict: '已有同名本地分支。请输入新的本地名称来跟踪所选远端。',
        duplicate: '同名分支已存在', invalidName: 'Git 不接受该名称' },
      en: { picker: 'Branches', local: 'Local branches', remote: 'Remote branches', search: 'Search branches', refresh: 'Fetch',
        loading: 'Loading branches…', refreshing: 'Refreshing remotes…', working: 'Working…', empty: 'No matching branches',
        current: 'Current branch', actions: 'Branch actions', cancel: 'Cancel', name: 'New branch name', retry: 'Reload',
        switch: 'Checkout', create: 'New', 'create-switch': 'New and checkout', rename: 'Rename branch', delete: 'Delete branch', copy: 'Copy branch',
        confirm: 'Confirm', detached: 'Detached HEAD', locate: 'Locate current branch', expand: 'Expand all', collapse: 'Collapse all', noBranches: 'No branches yet',
        createAsk: branch => 'Create a branch from ' + branch, renameAsk: branch => 'Rename ' + branch,
        deleteAsk: branch => 'Delete branch ' + branch + '? Unmerged branches will be refused.',
        copied: 'Branch name copied.', clipboardError: 'Could not copy. Check clipboard permissions.', updated: 'Branch operation completed.',
        fetched: 'Remote branches refreshed.', readOnly: 'This conversation is read-only.', error: 'Could not read or manage Git branches.',
        outsideWorkspace: 'The checkout or Git metadata is outside this conversation’s writable workspace.',
        localName: 'Local branch name', trackingConflict: 'A local branch already has that name. Choose a new name to track the selected remote.',
        duplicate: 'That branch already exists', invalidName: 'Git does not accept that name' },
    }
    // Menu styling adapted from dsh-git-branch-manage (MIT); see THIRD_PARTY_LICENSES.md.
    const css = `
.agb-dock { display: inline-flex; align-items: stretch; height: 28px; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary, #81858c); font-size: 13px; line-height: 20px; font-weight: 500; min-height: 28px; overflow: hidden; }
.agb-chip { display: inline-flex; align-items: center; gap: 4px; height: 100%; padding: 0 8px 0 8px; border: none; border-radius: 0; background: transparent; color: inherit; font: inherit; font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer; }
.agb-chip:hover { background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-label { max-width: 16em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agb-fly { box-sizing: border-box; position: fixed; z-index: 1000; width: max-content; min-width: 168px; max-width: min(400px, 80vw); padding: 4px; border: 0; border-radius: 20px; background: var(--dsw-specific-menu, var(--dsw-alias-surface-raised, #ffffff)); backdrop-filter: var(--dsw-menu-backdrop-filter); --dsw-elevation-stroke-color: var(--dsw-alias-border-l1); box-shadow: var(--dsw-elevation-prominent, var(--dsw-shadow-lv3)); display: flex; flex-direction: column; gap: 2px; }
.agb-ask { margin: 0; padding: 6px 8px; font-size: 13px; line-height: 20px; color: inherit; overflow-wrap: anywhere; }
.agb-detail { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9)); overflow-wrap: anywhere; }
.agb-actions { display: flex; gap: 2px; padding: 2px; }
.agb-actions button { flex: 1 1 0; height: 28px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
.agb-actions button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.agb-actions button:disabled { opacity: 0.5; cursor: default; }
.agb-actions button:last-child { color: var(--dsw-alias-label-primary-bluish, #4186f0); font-weight: 500; }
.agb-popup { box-sizing: border-box; position: fixed; z-index: 1000; display: flex; flex-direction: row; width: min(360px, calc(100vw - 24px)); max-height: min(420px, 60vh); overflow: hidden; padding: 4px; border: 0; border-radius: 20px; background: var(--dsw-specific-menu, var(--dsw-alias-surface-raised, #ffffff)); backdrop-filter: var(--dsw-menu-backdrop-filter); --dsw-elevation-stroke-color: var(--dsw-alias-border-l1); box-shadow: var(--dsw-elevation-prominent, var(--dsw-shadow-lv3)); --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2); --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2); }
.agb-tools { box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-end; gap: 2px; flex-shrink: 0; width: 32px; padding: 0 2px; margin-right: 4px; border-right: 0.5px solid color-mix(in srgb, currentColor 12%, transparent); }
.agb-tool { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin: 0 auto; border: none; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
.agb-tool:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-tool:disabled { opacity: 0.4; cursor: default; }
.agb-tool-running svg { animation: agb-tool-pulse 700ms ease-in-out infinite alternate; }
.agb-tool-running:disabled { opacity: 1; cursor: progress; }
.agb-main { box-sizing: border-box; display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
.agb-heading { padding: 6px 8px 4px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary, #81858c); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
.agb-rows { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.agb-row { box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 4px 8px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; text-align: left; cursor: pointer; }
.agb-row:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-selected, .agb-selected:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); }
.agb-picked, .agb-picked:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary-bluish, #4186f0) 18%, transparent); }
.agb-row-label { flex: 1 1 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agb-mark { background: color-mix(in srgb, #b58900 38%, transparent); border-radius: 2px; }
.agb-group { box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%; min-height: 28px; padding: 4px 8px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary, #81858c); font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; text-align: left; cursor: pointer; }
.agb-group:hover { background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-group-top { color: inherit; font-weight: 600; }
.agb-group-label { flex: 1 1 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agb-chevron { flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; width: 12px; height: 12px; transition: transform 120ms ease; }
.agb-expanded { transform: rotate(90deg); }
.agb-count { flex-shrink: 0; font-size: 12px; line-height: 20px; font-weight: 400; color: color-mix(in srgb, currentColor 55%, transparent); }
.agb-empty { padding: 10px 8px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary, #81858c); text-align: center; }
.agb-search-wrap { flex-shrink: 0; margin-top: 2px; padding-top: 4px; border-top: 0.5px solid color-mix(in srgb, currentColor 12%, transparent); }
.agb-search { box-sizing: border-box; width: 100%; height: 30px; padding: 0 8px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; }
.agb-search::placeholder { color: var(--dsw-alias-label-secondary, #81858c); }
.agb-search:focus { outline: none; background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-draft { box-sizing: border-box; width: 248px; height: 30px; padding: 0 8px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; }
.agb-draft::placeholder { color: var(--dsw-alias-label-secondary, #81858c); }
.agb-draft:focus { outline: none; background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-draft:disabled { opacity: 0.5; }
.agb-error { margin: 0; padding: 0 8px; font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-error); }
.agb-context { box-sizing: border-box; position: fixed; z-index: 1001; width: max-content; max-width: 280px; padding: 4px; border: 0; border-radius: 12px; background: var(--dsw-specific-menu, var(--dsw-alias-surface-raised, #ffffff)); backdrop-filter: var(--dsw-menu-backdrop-filter); --dsw-elevation-stroke-color: var(--dsw-alias-border-l1); box-shadow: var(--dsw-elevation-prominent, var(--dsw-shadow-lv3)); display: flex; flex-direction: column; gap: 2px; }
.agb-context-header { padding: 4px 8px 2px; font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.agb-context-item { display: inline-flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 4px 8px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 13px; line-height: 20px; text-align: left; white-space: nowrap; cursor: pointer; }
.agb-context-item:hover, .agb-context-item:focus-visible { background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent)); }
.agb-context-item:disabled { cursor: default; opacity: 0.45; }
.agb-context-item:disabled:hover { background: transparent; }
.agb-context-item:focus-visible { outline: none; }
.agb-context-item svg { flex-shrink: 0; opacity: 0.75; }
.agb-context-label { flex: 1 1 0; overflow: hidden; text-overflow: ellipsis; }
@keyframes agb-tool-pulse { from { opacity: 1 } to { opacity: .25 } }
.agb-chip, .agb-popup, .agb-context, .agb-fly { -webkit-app-region: no-drag; }
.agb-popup, .agb-context, .agb-fly { color: var(--dsw-alias-label-primary, CanvasText); }
.agb-chip svg, .agb-row svg { flex-shrink: 0; }
.agb-row:focus-visible { outline: 1px solid var(--dsw-alias-label-primary-bluish, #4186f0); outline-offset: -1px; }
.agb-draft { max-width: 100%; }
.agb-context, .agb-fly { max-height: calc(100vh - 24px); overflow: auto; }
.agb-error { max-height: 88px; overflow: auto; overflow-wrap: anywhere; white-space: pre-wrap; color: var(--dsw-alias-label-error, #d5304f); }
.agb-popup .agb-error { flex-shrink: 0; }
@media (prefers-reduced-motion: reduce) { .agb-tool-running svg { animation: none; } }
`

    async function call(action, body, signal) {
      const response = await fetch('/asuta-git-branch/api/' + action, { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      const payload = await response.json().catch(() => null)
      if (!response.ok || payload?.error || !payload) throw new Error(payload?.error || '')
      return payload.value
    }

    const branchIcon = size => icon('Branch', size)
    const icon = (name, size = 14, props) => h(ui['Icon' + name + 'OutlineRegular'], { size, 'aria-hidden': true, ...props })
    const fetchIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
      h('path', { d: 'M13 3 L5.9 10.1', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeDasharray: '2.4 1.6' }),
      h('path', { d: 'M5 5.9 V11 H10.1', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max))
    const composing = event => event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
    const button = (props, ...children) => h('button', { type: 'button', ...props }, ...children)
    const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    const noBranches = []

    function branchGroups(branches) {
      const remotes = new Set(branches.map(branch => branch.remote).filter(Boolean))
      return ['local', 'remote'].map(key => ({ key, items: branches.filter(branch => !!branch.remote === (key === 'remote'))
        .map(branch => ({ ...branch, display: branch.remote && remotes.size === 1 ? branch.localName : branch.name })) }))
    }

    function branchTree(items, search = '') {
      const root = new Map()
      for (const branch of items) {
        if (search && !branch.display.toLowerCase().includes(search) && !branch.name.toLowerCase().includes(search)) continue
        let path = '', children = root
        for (const segment of branch.display.split('/')) {
          path = path ? path + '/' + segment : segment
          if (!children.has(segment)) children.set(segment, { segment, path, children: new Map(), leaf: null })
          const node = children.get(segment)
          if (path === branch.display) node.leaf = branch
          children = node.children
        }
      }
      function finish(children) {
        return [...children.values()].map(node => {
          const segments = [node.segment]
          while (!search && !node.leaf && node.children.size === 1) {
            node = node.children.values().next().value
            segments.push(node.segment)
          }
          const kids = finish(node.children)
          return { path: node.path, label: segments.join('/'), leaf: node.leaf, kids,
            count: Number(!!node.leaf) + kids.reduce((sum, kid) => sum + kid.count, 0) }
        }).sort((a, b) => Number(!a.kids.length) - Number(!b.kids.length) || byName.compare(a.label, b.label))
      }
      return finish(root)
    }

    const folderKey = (group, path) => group + ':' + path
    const foldersOf = (group, nodes) => nodes.flatMap(node => node.kids.length
      ? [folderKey(group, node.path), ...foldersOf(group, node.kids)] : [])
    function currentFolders(ref) {
      const parts = (ref ?? '').slice('refs/heads/'.length).split('/')
      return parts.slice(0, -1).map((_, i) => folderKey('local', parts.slice(0, i + 1).join('/')))
    }
    function highlight(label, needle) {
      if (!needle) return label
      const lower = label.toLowerCase(), fragments = []
      let from = 0, match
      while ((match = lower.indexOf(needle, from)) !== -1) {
        fragments.push(label.slice(from, match), h('span', { key: match, className: 'agb-mark' }, label.slice(match, match + needle.length)))
        from = match + needle.length
      }
      fragments.push(label.slice(from))
      return fragments
    }

    function useLayerPlacement(active, layer, resolve, dismissOnMove) {
      useLayoutEffect(() => {
        const element = layer.current
        if (!active || !element) return
        const place = () => {
          const point = resolve(element)
          if (!point) return
          const { offsetWidth: width, offsetHeight: height } = element
          element.style.left = clamp(point.x, 12, innerWidth - width - 12) + 'px'
          element.style.top = clamp(point.y - (point.center ? height / 2 : 0), 12, innerHeight - height - 12) + 'px'
          element.style.visibility = 'visible'
        }
        const moved = dismissOnMove ?? place
        place()
        const observer = new ResizeObserver(place)
        observer.observe(element)
        window.addEventListener('resize', moved)
        window.addEventListener('scroll', moved, true)
        return () => {
          observer.disconnect()
          window.removeEventListener('resize', moved)
          window.removeEventListener('scroll', moved, true)
        }
      }, [active, layer, resolve, dismissOnMove])
    }

    function BranchPicker({ t, anchor, menuId, status, list, loading, busy, error, setError, reload, action, toast, close }) {
      const [query, setQuery] = useState(''), [selected, setSelected] = useState(null)
      const [treeState, setTreeState] = useState(null), [context, setContext] = useState(null), [dialog, setDialog] = useState(null)
      const [draft, setDraft] = useState(''), [locateTick, setLocateTick] = useState(0)
      const pop = useRef(null), rows = useRef(null), search = useRef(null), contextRef = useRef(null), fly = useRef(null)
      const dialogInput = useRef(null), dialogConfirm = useRef(null)
      const current = status?.current
      const branches = list?.root === status?.root ? (list?.branches ?? noBranches) : noBranches
      const hasList = list && list.root === status?.root
      const allowed = hasList && status.writable
      const writeBlock = status?.writeBlock === 'outside-workspace' ? t.outsideWorkspace : t.readOnly
      const groups = useMemo(() => branchGroups(branches), [branches])
      const fullTrees = useMemo(() => groups.map(group => ({ ...group, nodes: branchTree(group.items) })), [groups])
      const allFolders = useMemo(() => fullTrees.flatMap(group => foldersOf(group.key, group.nodes)), [fullTrees])
      const defaultTree = useMemo(() => ({ local: true, remote: branches.length <= 8,
        folders: new Set(branches.length <= 8 ? allFolders : currentFolders(current)) }), [branches, allFolders, current])
      const state = treeState ?? defaultTree
      const needle = query.trim().toLowerCase()
      const trees = useMemo(() => needle ? groups.map(group => ({ ...group, nodes: branchTree(group.items, needle) })) : fullTrees,
        [groups, fullTrees, needle])
      const allExpanded = state.local && state.remote && allFolders.every(folder => state.folders.has(folder))
      const dismissContext = useCallback(() => setContext(null), [])

      useLayoutEffect(() => {
        const place = () => {
          const rect = anchor.current?.getBoundingClientRect()
          if (!rect || !pop.current) return
          pop.current.style.left = clamp(rect.left, 12, innerWidth - 360 - 12) + 'px'
          pop.current.style.bottom = innerHeight - rect.top + 6 + 'px'
          pop.current.style.maxHeight = 'min(420px, 60vh, ' + Math.max(0, rect.top - 18) + 'px)'
          pop.current.style.visibility = 'visible'
        }
        place()
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        search.current?.focus({ preventScroll: true })
        return () => {
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
        }
      }, [anchor])
      useEffect(() => {
        const outside = event => {
          if ([anchor, contextRef, fly].some(ref => ref.current?.contains(event.target))) return
          setContext(null)
          if (!busy) setDialog(null)
          if (!pop.current?.contains(event.target)) close()
        }
        document.addEventListener('pointerdown', outside, true)
        return () => document.removeEventListener('pointerdown', outside, true)
      }, [anchor, busy, close])
      const contextPoint = useCallback(() => context?.point, [context])
      const flyPoint = useCallback(element => {
        if (dialog?.point) return dialog.point
        const card = pop.current?.getBoundingClientRect()
        if (!card) return null
        const row = rowOf(dialog?.branch.ref)?.getBoundingClientRect() ?? card
        const fitsRight = card.right + 6 + element.offsetWidth <= innerWidth - 12
        const x = fitsRight ? card.right + 6 : card.left - 6 - element.offsetWidth
        return { x, y: row.top + row.height / 2, center: true }
      }, [dialog])
      useLayerPlacement(context, contextRef, contextPoint, dismissContext)
      useLayerPlacement(dialog, fly, flyPoint)
      useLayoutEffect(() => {
        if (dialog) {
          (dialogInput.current ?? dialogConfirm.current)?.focus({ preventScroll: true })
          if (dialog.kind === 'rename') dialogInput.current?.select()
        }
      }, [dialog])
      useLayoutEffect(() => {
        if (context?.keyboard) contextRef.current?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true })
      }, [context])
      useLayoutEffect(() => {
        if (needle || !current || !hasList) return
        const frame = requestAnimationFrame(() => rowOf(current)?.scrollIntoView({ block: 'center' }))
        return () => cancelAnimationFrame(frame)
      }, [current, hasList, locateTick, needle])

      function rowOf(ref) {
        return ref && rows.current?.querySelector('[data-branch-ref="' + CSS.escape(ref) + '"]')
      }
      function locate() {
        setQuery(''); setSelected(null); setContext(null)
        setTreeState({ ...state, local: true, folders: new Set([...state.folders, ...currentFolders(current)]) })
        setLocateTick(value => value + 1)
      }
      function toggleFolder(key) {
        const folders = new Set(state.folders)
        if (folders.has(key)) folders.delete(key)
        else folders.add(key)
        setTreeState({ ...state, folders })
      }
      function showContext(branch, event, keyboard = false) {
        if (busy) return
        event.preventDefault(); event.stopPropagation()
        const rect = keyboard && event.target.getBoundingClientRect()
        setDialog(null); setError('')
        setContext({ branch, keyboard, point: rect ? { x: rect.left + 18, y: rect.bottom } : { x: event.clientX, y: event.clientY } })
      }
      function run(kind, branch, point) {
        setContext(null); setError('')
        if (kind === 'copy') {
          void copyName(branch.display).then(() => toast(t.copied), () => setError(t.clipboardError))
          return
        }
        if (!allowed || busy) return
        setSelected(branch.ref)
        if (kind === 'switch') {
          if (branch.ref === current) return
          const conflicting = branch.remote && branches.some(candidate => !candidate.remote && candidate.name === branch.localName && candidate.upstream !== branch.ref)
          if (!conflicting) { void action(kind, branch); return }
        }
        setDraft(kind === 'rename' ? branch.name : '')
        setDialog({ kind, branch, point })
      }
      function restoreBranch(ref) {
        const target = rowOf(ref) ?? search.current
        target?.focus({ preventScroll: true })
      }
      function keydown(event) {
        if (composing(event)) return
        const key = event.key
        const target = event.target.closest('[data-branch-ref]')
        const inSearch = event.target === search.current
        const leaves = [...(rows.current?.querySelectorAll('[data-branch-ref]') ?? [])]
        const picked = leaves.findIndex(el => el.dataset.branchRef === selected)
        const branchOf = ref => groups.flatMap(group => group.items).find(branch => branch.ref === ref)
        if (key === 'Escape') {
          event.preventDefault(); event.stopPropagation()
          if (context) { dismissContext(); restoreBranch(context.branch.ref) }
          else if (dialog) { if (!busy) { setDialog(null); restoreBranch(dialog.branch.ref) } }
          else close(true)
        } else if (target && (key === 'ContextMenu' || (key === 'F10' && event.shiftKey))) {
          const branch = branchOf(target.dataset.branchRef)
          if (branch) showContext(branch, event, true)
        } else if (!context && !dialog && (inSearch || target) && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
          if (inSearch && (key === 'Home' || key === 'End')) return
          if (!leaves.length) return
          event.preventDefault(); event.stopPropagation()
          const index = target ? leaves.indexOf(target) : picked
          const next = key === 'Home' ? 0 : key === 'End' ? leaves.length - 1
            : index < 0 ? (key === 'ArrowUp' ? leaves.length - 1 : 0)
              : (index + (key === 'ArrowUp' ? -1 : 1) + leaves.length) % leaves.length
          const leaf = leaves[next]
          setSelected(leaf.dataset.branchRef)
          leaf.focus({ preventScroll: true }); leaf.scrollIntoView({ block: 'nearest' })
        } else if (!context && !dialog && !event.altKey && key === 'Enter' && (inSearch || target)) {
          event.preventDefault(); event.stopPropagation()
          const branch = branchOf(target?.dataset.branchRef ?? (leaves[picked] ?? leaves[0])?.dataset.branchRef)
          if (branch) run('switch', branch)
        }
      }

      const groupRow = (key, label, count, depth, open, toggle) => h(toggle ? 'button' : 'div', {
        key, className: 'agb-group' + (depth ? '' : ' agb-group-top'), style: { paddingLeft: 8 + depth * 12 },
        ...(toggle ? { type: 'button', 'aria-expanded': open, onClick: toggle } : { role: 'presentation' }),
      }, icon('ChevronRight', 12, { className: 'agb-chevron' + (open ? ' agb-expanded' : '') }),
      h('span', { className: 'agb-group-label' }, highlight(label, needle)), h('span', { className: 'agb-count' }, '(' + count + ')'))
      function renderTree(group, nodes, depth) {
        return nodes.flatMap(node => {
          const result = [], branch = node.leaf
          if (branch) {
            const active = current === branch.ref, picked = selected === branch.ref || dialog?.branch.ref === branch.ref
            result.push(button({ key: branch.ref, role: 'menuitem', className: 'agb-row' + (picked ? ' agb-picked' : active ? ' agb-selected' : ''),
              'data-branch-ref': branch.ref, 'aria-current': active || undefined, title: branch.display,
              style: { paddingLeft: 8 + depth * 12 + 18 }, onClick: () => { setSelected(branch.ref); setError('') },
              onContextMenu: event => showContext(branch, event) },
            h('span', { className: 'agb-row-label' }, highlight(node.label, needle)), active && icon('Check', 14, { title: t.current })))
          }
          if (node.kids.length) {
            const key = folderKey(group, node.path), expanded = !!needle || state.folders.has(key)
            result.push(groupRow(key, node.label, node.count - Number(!!branch), depth, expanded, needle ? null : () => toggleFolder(key)))
            if (expanded) result.push(...renderTree(group, node.kids, depth + 1))
          }
          return result
        })
      }
      const rendered = trees.flatMap(({ key, nodes }) => {
        if (!nodes.length) return []
        const expanded = !!needle || state[key]
        return [groupRow(key, t[key], nodes.reduce((count, node) => count + node.count, 0), 0, expanded,
          needle ? null : () => setTreeState({ ...state, [key]: !expanded })), ...(expanded ? renderTree(key, nodes, 1) : [])]
      })
      const tool = (label, glyph, onClick, disabled = false, running = false) => button({ className: 'agb-tool' + (running ? ' agb-tool-running' : ''),
        disabled, title: label, 'aria-label': label, onClick }, glyph)
      const message = error && h('p', { className: 'agb-error', role: 'alert' }, error)
      const main = h('div', { className: 'agb-popup', id: menuId, ref: pop, role: 'menu', 'aria-label': t.picker,
        'aria-busy': !!busy || loading, style: { visibility: 'hidden' }, onKeyDown: keydown },
      h('div', { className: 'agb-tools', role: 'toolbar', 'aria-label': t.picker },
        tool(t.locate, icon('Goal', 16), locate, !current),
        hasList && list.hasRemotes && tool(t.refresh, fetchIcon(), () => { void action('fetch') }, !allowed || !!busy, busy === 'fetch'),
        tool(allExpanded ? t.collapse : t.expand, icon(allExpanded ? 'ChevronUp' : 'ChevronDown'),
          () => setTreeState({ local: !allExpanded, remote: !allExpanded, folders: new Set(allExpanded ? [] : allFolders) }), !branches.length || !!needle)),
      h('div', { className: 'agb-main' }, h('div', { className: 'agb-heading' }, t.picker),
        h('div', { className: 'agb-rows', ref: rows, role: 'presentation' }, rendered,
          !rendered.length && h('div', { className: 'agb-empty', role: 'status' }, loading ? t.loading : needle ? t.empty : t.noBranches),
          !hasList && !loading && error && button({ className: 'agb-group', onClick: reload }, t.retry)),
        !dialog && message,
        hasList && !allowed && h('div', { className: 'agb-heading', role: 'status' }, writeBlock),
        busy && busy !== 'fetch' && !dialog && h('div', { className: 'agb-heading', role: 'status' }, t.working),
        h('div', { className: 'agb-search-wrap' }, h('input', { className: 'agb-search', ref: search, type: 'text',
          value: query, placeholder: t.search, 'aria-label': t.search, spellCheck: false, autoComplete: 'off',
          onChange: event => { setQuery(event.target.value); setSelected(null); setContext(null) } }))))

      let contextMenu = null
      if (context) {
        const { branch, point } = context, active = current === branch.ref
        const items = []
        if (allowed) {
          if (!active) items.push(['switch', 'Branch'])
          items.push(['create', 'Plus'], ['create-switch', 'Branch'])
          if (!branch.remote) {
            items.push(['rename', 'Edit'])
            if (!active) items.push(['delete', 'Trash'])
          }
        }
        items.push(['copy', 'Copy'])
        contextMenu = h('div', { className: 'agb-context', ref: contextRef, role: 'menu', 'aria-label': t.actions,
          style: { visibility: 'hidden' }, onKeyDown: event => {
            if (composing(event)) return
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return keydown(event)
            event.preventDefault(); event.stopPropagation()
            const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled)')]
            if (!buttons.length) return
            const at = buttons.indexOf(event.target)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
              : event.key === 'ArrowDown' ? (at + 1) % buttons.length : at <= 0 ? buttons.length - 1 : at - 1
            buttons[next]?.focus()
          } }, h('div', { className: 'agb-context-header', title: branch.display }, branch.display),
        items.map(([kind, glyph]) => button({ key: kind, role: 'menuitem', className: 'agb-context-item', disabled: !!busy,
          onClick: () => { restoreBranch(branch.ref); run(kind, branch, point) } }, icon(glyph), h('span', { className: 'agb-context-label' }, t[kind]))))
      }
      let form = null
      if (dialog) {
        const { kind, branch } = dialog, deleting = kind === 'delete', switching = kind === 'switch'
        const ask = deleting ? t.deleteAsk(branch.display) : switching ? t.trackingConflict
          : kind === 'rename' ? t.renameAsk(branch.display) : t.createAsk(branch.display)
        const name = draft.trim()
        const invalid = name && (name.startsWith('-') || name.includes('..') || name.includes('@{') ||
          /[\\\x00-\x20\x7f~^:?*\[]/.test(name) || name.endsWith('.') ||
          name.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock')))
        const duplicate = name && branches.some(candidate => !candidate.remote && candidate.name === name)
        const hint = !deleting && (invalid ? t.invalidName : duplicate && (kind !== 'rename' || name !== branch.name) ? t.duplicate : '')
        const valid = deleting || (!!name && !hint && (kind !== 'rename' || name !== branch.name))
        const confirmLabel = kind === 'create-switch' || switching ? t[kind] : t.confirm
        form = h('form', { className: 'agb-fly', ref: fly, role: 'dialog', 'aria-label': ask, style: { visibility: 'hidden' },
          onKeyDown: event => {
            if (event.key === 'Enter' && composing(event)) event.preventDefault()
            if (event.key === 'Escape') keydown(event)
          }, onSubmit: async event => {
            event.preventDefault()
            if (!valid || !allowed || busy) return
            if (await action(kind, branch, deleting ? undefined : name)) { setDialog(null); search.current?.focus({ preventScroll: true }) }
          } }, h('p', { className: 'agb-ask' }, ask),
        !deleting && h('input', { className: 'agb-draft', ref: dialogInput, type: 'text', value: draft, maxLength: 255,
          spellCheck: false, autoComplete: 'off', disabled: !!busy, placeholder: switching ? t.localName : t.name,
          'aria-label': switching ? t.localName : t.name, 'aria-invalid': !!hint, onChange: event => { setDraft(event.target.value); setError('') } }),
        hint && h('p', { className: 'agb-error', role: 'status' }, hint), message,
        h('div', { className: 'agb-actions' }, button({ disabled: !!busy, onClick: () => { setDialog(null); setError(''); restoreBranch(branch.ref) } }, t.cancel),
          h('button', { type: 'submit', ref: dialogConfirm, disabled: !valid || !allowed || !!busy }, busy ? t.working : confirmLabel)))
      }
      return createPortal(h(React.Fragment, null, main, contextMenu, form), document.body)
    }

    async function copyName(name) {
      try { await navigator.clipboard.writeText(name); return } catch {}
      const focused = document.activeElement
      const field = document.createElement('textarea')
      field.value = name
      field.setAttribute('readonly', '')
      field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
      document.body.append(field)
      try {
        field.select()
        if (!document.execCommand('copy')) throw new Error('clipboard unavailable')
      } finally { field.remove(); focused?.focus() }
    }

    function BranchChip({ sessionId }) {
      const t = words[/^zh/i.test(document.documentElement.lang) ? 'zh' : 'en']
      const [status, setStatus] = useState(null), [list, setList] = useState(null), [open, setOpen] = useState(false)
      const [busy, setBusy] = useState(''), [loading, setLoading] = useState(false)
      const [error, setError] = useState(''), [notice, setNotice] = useState(null)
      const anchor = useRef(null), live = useRef(false), mutation = useRef(false)
      const headRead = useRef(null), listRead = useRef(null), toastKey = useRef(0)
      const menuId = React.useId()
      const close = useCallback((restoreFocus = false) => {
        setOpen(false)
        if (restoreFocus) anchor.current?.focus()
      }, [])
      const toast = useCallback(text => {
        if (live.current) setNotice({ text, id: ++toastKey.current })
      }, [])

      const refreshHead = useCallback(async () => {
        if (headRead.current || mutation.current || document.visibilityState === 'hidden') return
        const read = new AbortController()
        headRead.current = read
        try {
          const value = await call('head', { sessionId }, read.signal)
          if (!read.signal.aborted && live.current && !mutation.current) setStatus(value)
        } catch { /* a session can take a moment to connect */ }
        finally { if (headRead.current === read) headRead.current = null }
      }, [sessionId])

      const load = useCallback(async ({ quiet = false } = {}) => {
        headRead.current?.abort()
        listRead.current?.abort()
        const read = new AbortController()
        listRead.current = read
        setLoading(true)
        try {
          const value = await call('list', { sessionId }, read.signal)
          if (!read.signal.aborted && live.current) { setList(value); setStatus(value) }
        } catch (reason) {
          if (!read.signal.aborted && live.current && !quiet) setError(reason.message || t.error)
        } finally {
          if (listRead.current === read) { listRead.current = null; if (live.current) setLoading(false) }
        }
      }, [sessionId, t])

      useEffect(() => {
        live.current = true
        void refreshHead()
        const soon = setTimeout(refreshHead, 900), tick = setInterval(refreshHead, 12_000)
        window.addEventListener('focus', refreshHead)
        document.addEventListener('visibilitychange', refreshHead)
        updates.addEventListener('branches', refreshHead)
        return () => {
          live.current = false
          headRead.current?.abort(); headRead.current = null
          listRead.current?.abort(); listRead.current = null
          clearTimeout(soon); clearInterval(tick)
          window.removeEventListener('focus', refreshHead)
          document.removeEventListener('visibilitychange', refreshHead)
          updates.removeEventListener('branches', refreshHead)
        }
      }, [refreshHead])

      const reload = () => { setError(''); if (!mutation.current) void load() }
      const toggle = () => {
        if (open) return close()
        setOpen(true); reload()
      }
      async function mutate(action, branch, name) {
        if (mutation.current || !list?.root) return false
        mutation.current = true
        headRead.current?.abort()
        listRead.current?.abort()
        setBusy(action); setError('')
        let succeeded = false
        try {
          await call(action, { sessionId, root: list.root, ref: branch?.ref, oid: branch?.oid, name }, AbortSignal.timeout(95_000))
          succeeded = true
        } catch (reason) {
          if (live.current) setError(reason.message || t.error)
        } finally {
          if (live.current) {
            await load({ quiet: !succeeded })
            if (live.current) {
              setBusy('')
              if (succeeded && action === 'fetch') toast(t.fetched)
            }
          }
          mutation.current = false
          updates.dispatchEvent(new Event('branches'))
        }
        return succeeded
      }

      if (!status && !open) return null
      const current = status?.current?.slice('refs/heads/'.length) ?? (status?.detached ? t.detached + ' · ' + status.detached : t.picker)
      return h(React.Fragment, null,
        h('span', { className: 'agb-dock' }, button({ ref: anchor, className: 'agb-chip', title: current, 'aria-label': t.picker + ': ' + current,
          'aria-haspopup': 'menu', 'aria-controls': open ? menuId : undefined, 'aria-expanded': open, onClick: toggle },
        branchIcon(12), h('span', { className: 'agb-label' }, current))),
        open && h(BranchPicker, { t, anchor, menuId, status, list, loading, busy, error, setError, reload, action: mutate, toast, close }),
        notice && h(ui.Toast, { key: notice.id, text: notice.text, onDone: () => setNotice(value => value?.id === notice.id ? null : value) }))
    }

    function Placement(props) {
      const directory = props.useProjection('workingDirectory')
      return props.sessionId ? h(BranchChip, { key: props.sessionId + ':' + (directory ?? ''), sessionId: props.sessionId }) : null
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = 'dsh-asuta-git-branch'
          style.textContent = css
          document.head.append(style)
          return () => style.remove()
        }, 'git-branch: style')
        ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, id: ID, order: 6 }, Placement)), 'git-branch: composer')
      },
    }
  },
})
