window.__ModuleLoader__.load({
  id: 'dsh-asuta-model-group-label',
  factory(require) {
    const { createElement: h } = require('react')
    const { Tag } = require('@deepseek-ai/dsh-client-ui-primitives')
    const slot = 'conversation.input.model.label'
    const badgeLayout = { display: 'inline-flex', verticalAlign: 'baseline', alignItems: 'center', maxWidth: '100%', gap: 4, whiteSpace: 'nowrap' }
    const storageKey = 'dsh-model-group-label:favorites:v1'
    const colorStorageKey = 'dsh-model-group-label:colors:v1'
    const palette = {
      rose: ['#e66885', '玫红', 'Rose'], amber: ['#d4942f', '琥珀', 'Amber'],
      green: ['#43ab77', '绿色', 'Green'], teal: ['#2aa4a6', '青色', 'Teal'],
      blue: ['#629af0', '蓝色', 'Blue'], violet: ['#ab80ed', '紫色', 'Violet'],
    }
    const rowSelector = 'button[role="menuitemradio"]:has([data-cdx-model-key])'
    const modelPane = '[role="group"][style*="--dsh-model-anchor:"]'
    const listSelector = '[role="menu"].scrollable'
    const modelList = modelPane + ' > ' + listSelector
    const changedNodeSelector = rowSelector + ', [data-cdx-model-key], ' + listSelector
    function installFavorites(ctx) {
      let favorites = readFavorites(), colors = readColors(), scheduled = false, stopped = false, picker
      const controls = new Map(), menus = new Map(), openingLists = new Map()
      function readFavorites() {
        try { return new Set(JSON.parse(localStorage.getItem(storageKey) || '[]').filter(key => typeof key === 'string')) }
        catch { return new Set() }
      }
      function readColors() {
        try {
          return new Map(Object.entries(JSON.parse(localStorage.getItem(colorStorageKey) || '{}'))
            .filter(([, color]) => Object.hasOwn(palette, color)))
        } catch { return new Map() }
      }
      function isChinese() {
        return (ctx.locale.getSnapshot?.().active || navigator.language).toLowerCase().startsWith('zh')
      }
      function copy(key) {
        return (isChinese()
          ? { folder: '收藏模型', add: '收藏', remove: '取消收藏', color: '模型背景色', clear: '无颜色' }
          : { folder: 'Favorite models', add: 'Favorite', remove: 'Remove favorite', color: 'Model background color', clear: 'No color' })[key]
      }
      const css = document.createElement('style')
      css.dataset.plugin = 'dsh-asuta-model-group-label'
      // Keep the native anchor and viewport insets; don't resize to each result set.
      css.textContent = modelPane + '{width:min(280px,calc(100vw - 24px));height:stretch}' +
        '[data-menu-group]:has(>[data-cdx-model-row]){position:relative}' +
        '[data-menu-group]>[data-cdx-model-row]{padding-inline-end:59px}' +
        '.cdx-model-star,.cdx-model-color{box-sizing:border-box;width:28px;height:28px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;cursor:pointer;font:inherit;font-size:17px}' +
        '[data-menu-group]>.cdx-model-star,[data-menu-group]>.cdx-model-color{position:absolute;inset-inline-end:3px;transform:translateY(calc(-100% - 3px))}' +
        '[data-menu-group]>.cdx-model-color{inset-inline-end:32px}' +
        '.cdx-model-color{width:25px;display:grid;place-items:center;order:1;opacity:.55}' +
        '.cdx-model-color:hover,.cdx-model-color:focus-visible,.cdx-model-color[aria-expanded="true"],.cdx-model-color[data-colored]{opacity:1}' +
        '.cdx-model-color::before{content:"";width:12px;height:12px;box-sizing:border-box;border:1px solid currentColor;border-radius:4px;background:var(--cdx-model-tint,transparent)}' +
        '.cdx-model-favorite-row>.cdx-model-star{order:2}' +
        '.cdx-model-star[aria-pressed="true"]{color:var(--dsw-alias-brand-primary,#eab54d)}' +
        '.cdx-model-star:hover,.cdx-model-color:hover,.cdx-model-favorite-choice:hover{background:var(--dsw-alias-interactive-bg-hover)}' +
        '.cdx-model-favorites{margin-bottom:4px;border-bottom:1px solid var(--dsw-alias-border-l2);padding-bottom:4px}' +
        '.cdx-model-favorites-label{padding:4px 7px 2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-weight:500}' +
        '.cdx-model-favorite-row{display:flex;align-items:center;padding-inline-end:3px;gap:3px;border-radius:var(--dsw-radius-md)}' +
        '.cdx-model-favorite-choice{flex:1;min-width:0;text-align:start;min-height:34px;padding:5px 7px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font-family:inherit;font-size:13px;line-height:18px;font-weight:400;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '[data-cdx-model-color]{background-image:linear-gradient(color-mix(in srgb,var(--cdx-model-tint) 22%,transparent),color-mix(in srgb,var(--cdx-model-tint) 22%,transparent))!important}' +
        '.cdx-model-palette{position:fixed;inset:auto;margin:0;box-sizing:border-box;max-width:calc(100vw - 16px);width:max-content;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-l2,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:0 8px 24px #0004;z-index:1000;-webkit-app-region:no-drag}' +
        '.cdx-model-swatches{display:flex;flex-wrap:wrap;gap:4px}' +
        '.cdx-model-swatch{height:26px;min-width:26px;padding:0 5px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--cdx-model-tint,transparent);color:inherit;cursor:pointer;font:inherit;font-size:11px}' +
        '.cdx-model-swatch[aria-pressed="true"]{box-shadow:inset 0 0 0 2px var(--dsw-alias-label-primary,CanvasText)}' +
        '.cdx-model-star:focus-visible,.cdx-model-color:focus-visible,.cdx-model-swatch:focus-visible,.cdx-model-favorite-choice:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}'
      document.head.append(css)
      function toggle(key) {
        favorites.has(key) ? favorites.delete(key) : favorites.add(key)
        try { localStorage.setItem(storageKey, JSON.stringify([...favorites])) } catch {}
        reconcile()
      }
      function findModelSearch(menu) {
        return [...menu.parentElement.querySelectorAll('[role="searchbox"][aria-controls]')]
          .find(input => input.getAttribute('aria-controls') === menu.id)
      }
      function syncVisibleModelHighlight(menu, search) {
        const top = menu.getBoundingClientRect().top + menu.clientTop
        const bottom = top + menu.clientHeight
        const rows = [...menu.querySelectorAll(rowSelector)].filter(row => !row.disabled)
        const highlighted = document.getElementById(search.getAttribute('aria-activedescendant'))
        const inView = (row, fully) => {
          const bounds = row.getBoundingClientRect()
          const heading = row.parentElement.querySelector(':scope > [data-menu-group-heading]')
          const visibleTop = Math.max(top, heading?.getBoundingClientRect().bottom ?? top)
          return fully ? bounds.top >= visibleTop && bounds.bottom <= bottom : bounds.bottom > visibleTop && bounds.top < bottom
        }
        if (rows.includes(highlighted) && inView(highlighted, true)) return
        const visible = rows.find(row => inView(row, true)) ?? rows.find(row => inView(row, false))
        if (!visible || visible === highlighted) return
        // The native row's focus handler updates the model that Enter and Tab select.
        visible.focus({ preventScroll: true })
        search.focus({ preventScroll: true })
      }
      function removeFavorite(menu, item) {
        const scrollTop = menu.scrollTop
        const search = findModelSearch(menu)
        if (item.line.contains(document.activeElement)) {
          const choices = [...item.line.parentElement.querySelectorAll('.cdx-model-favorite-choice')]
          const index = choices.indexOf(item.choice)
          const next = choices.slice(index + 1).find(choice => !choice.disabled)
          const previous = choices.slice(0, index).findLast(choice => !choice.disabled)
          const focus = next ?? previous ?? search ?? item.data.row.nextElementSibling
          // Transfer focus before removing the row so the host keeps the menu open.
          focus?.focus({ preventScroll: true })
        }
        openingLists.get(menu)?.finish()
        toggle(item.data.key)
        menu.scrollTop = scrollTop
        if (search === document.activeElement && !menu.querySelector('.cdx-model-favorite-choice:not(:disabled)')) {
          syncVisibleModelHighlight(menu, search)
        }
      }
      function paint(star, key, label) {
        const selected = favorites.has(key), text = selected ? '★' : '☆'
        if (star.textContent !== text) star.textContent = text
        star.setAttribute('aria-pressed', String(selected))
        const title = copy(selected ? 'remove' : 'add') + ' · ' + label
        star.title = title + ' (F2)'
        star.setAttribute('aria-label', title)
      }
      function starButton(action) {
        const star = document.createElement('button')
        star.type = 'button'; star.className = 'cdx-model-star'
        star.setAttribute('aria-keyshortcuts', 'F2')
        star.addEventListener('click', action)
        return star
      }
      function colorButton(getKey) {
        const button = document.createElement('button')
        button.type = 'button'; button.className = 'cdx-model-color'
        button.setAttribute('aria-keyshortcuts', 'F3')
        button.setAttribute('aria-expanded', 'false')
        button.addEventListener('click', event => openPalette(button, getKey, event.detail === 0 ? document.activeElement : button))
        return button
      }
      function paintColor(row, button, key, name) {
        const color = colors.get(key)
        if (color) {
          row.dataset.cdxModelColor = color
          row.style.setProperty('--cdx-model-tint', palette[color][0])
          button.style.setProperty('--cdx-model-tint', palette[color][0])
        } else {
          delete row.dataset.cdxModelColor
          row.style.removeProperty('--cdx-model-tint')
          button.style.removeProperty('--cdx-model-tint')
        }
        button.toggleAttribute('data-colored', !!color)
        const title = copy('color') + ' · ' + name
        button.title = title + ' (F3)'
        button.setAttribute('aria-label', title)
      }
      function closePalette(restoreFocus = false) {
        if (!picker) return
        const { button, popup, listeners, previousFocus } = picker
        picker = undefined
        listeners.abort()
        button.setAttribute('aria-expanded', 'false')
        const focus = previousFocus?.isConnected ? previousFocus : button
        if (restoreFocus && focus.isConnected) focus.focus({ preventScroll: true })
        popup.remove()
      }
      function openPalette(button, getKey, previousFocus) {
        if (picker?.button === button) { closePalette(true); return }
        closePalette()
        const key = getKey(), menu = button.closest(modelList)
        if (!key || !menu) return
        const popup = document.createElement('div'), swatches = document.createElement('div')
        popup.className = 'cdx-model-palette'
        popup.setAttribute('role', 'group')
        popup.setAttribute('aria-label', copy('color'))
        swatches.className = 'cdx-model-swatches'
        popup.append(swatches)
        const current = colors.get(key)
        for (const color of [...Object.keys(palette), undefined]) {
          const choice = document.createElement('button')
          const name = color ? palette[color][isChinese() ? 1 : 2] : copy('clear')
          choice.type = 'button'; choice.className = 'cdx-model-swatch'
          choice.title = name; choice.setAttribute('aria-label', name)
          choice.setAttribute('aria-pressed', String(color === current))
          if (color) choice.style.setProperty('--cdx-model-tint', palette[color][0])
          else choice.textContent = name
          choice.addEventListener('click', () => {
            if (color) colors.set(key, color)
            else colors.delete(key)
            try { localStorage.setItem(colorStorageKey, JSON.stringify(Object.fromEntries(colors))) } catch {}
            closePalette(true)
            reconcile()
          })
          swatches.append(choice)
        }
        // Keep the popup inside the native menu for its focus and outside-click checks.
        if (typeof popup.showPopover === 'function') popup.setAttribute('popover', 'manual')
        menu.append(popup)
        popup.showPopover?.()
        const anchor = button.getBoundingClientRect(), { width, height } = popup.getBoundingClientRect()
        popup.style.left = Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8)) + 'px'
        popup.style.top = (anchor.bottom + height + 4 <= innerHeight - 8 ? anchor.bottom + 4 : Math.max(8, anchor.top - height - 4)) + 'px'
        const listeners = new AbortController()
        const options = { capture: true, signal: listeners.signal }
        picker = { key, button, getKey, popup, listeners, previousFocus }
        button.setAttribute('aria-expanded', 'true')
        document.addEventListener('pointerdown', event => {
          if (!popup.contains(event.target) && !button.contains(event.target)) closePalette()
        }, options)
        menu.addEventListener('scroll', () => closePalette(), options)
        window.addEventListener('resize', () => closePalette(), options)
        swatches.querySelector('[aria-pressed="true"]').focus({ preventScroll: true })
      }
      function reconcileOpeningLists() {
        for (const [list, opening] of openingLists) if (!list.isConnected) {
          opening?.finish()
          openingLists.delete(list)
        }
        for (const list of document.querySelectorAll(modelList)) {
          if (openingLists.has(list)) continue
          const pane = list.parentElement
          const listeners = new AbortController()
          const interaction = { capture: true, signal: listeners.signal }
          const finish = () => {
            listeners.abort()
            // Remember an interacted-with list until its pane unmounts.
            if (list.isConnected) openingLists.set(list, null)
            else openingLists.delete(list)
          }
          const reset = () => { if (menus.has(list) && list.scrollTop !== 0) list.scrollTop = 0 }
          openingLists.set(list, { finish, reset })
          // DSH may scroll to the selected model again when its catalog reloads.
          list.addEventListener('scroll', reset, { signal: listeners.signal })
          pane.addEventListener('pointerdown', finish, interaction)
          pane.addEventListener('wheel', finish, { ...interaction, passive: true })
          pane.addEventListener('keydown', finish, interaction)
          reset()
        }
      }
      function reconcile() {
        if (stopped) return
        const byMenu = new Map(), seen = new Set()
        for (const row of document.querySelectorAll(rowSelector)) {
          const label = row.querySelector('[data-cdx-model-key]')
          const menu = row.closest('[role="menu"]')
          if (!menu || !row.parentElement?.matches('[data-menu-group]')) continue
          seen.add(row)
          let actions = controls.get(row)
          if (!actions) {
            const getKey = () => row.querySelector('[data-cdx-model-key]')?.dataset.cdxModelKey
            const star = starButton(() => { const key = getKey(); if (key) toggle(key) })
            actions = { star, color: colorButton(getKey) }
            row.setAttribute('data-cdx-model-row', '')
            controls.set(row, actions)
          }
          const { star, color } = actions
          if (row.nextElementSibling !== star || star.nextElementSibling !== color) row.after(star, color)
          const key = label.dataset.cdxModelKey, name = label.dataset.cdxModelName
          paint(star, key, name)
          paintColor(row, color, key, name)
          const list = byMenu.get(menu) || []
          if (favorites.has(key)) list.push({ key, name, group: label.dataset.cdxModelGroup, row })
          byMenu.set(menu, list)
        }
        for (const [row, actions] of controls) if (!seen.has(row)) removeControls(row, actions)
        for (const [menu, entry] of menus) if (!byMenu.get(menu)?.length) { entry.section.remove(); menus.delete(menu) }
        for (const [menu, rows] of byMenu) {
          if (!rows.length) continue
          let entry = menus.get(menu)
          if (!entry) {
            const section = document.createElement('section')
            section.className = 'cdx-model-favorites'; section.setAttribute('aria-label', copy('folder'))
            const heading = document.createElement('div')
            heading.className = 'cdx-model-favorites-label'; heading.textContent = copy('folder')
            section.append(heading); menu.prepend(section)
            entry = { section, rows: new Map() }; menus.set(menu, entry)
            // A catalog reload can populate favorites after the picker has mounted.
            openingLists.get(menu)?.reset()
          }
          for (const [key, item] of entry.rows) if (!rows.some(row => row.key === key)) { item.line.remove(); entry.rows.delete(key) }
          let previous = entry.section.firstElementChild
          for (const data of rows) {
            let item = entry.rows.get(data.key)
            if (!item) {
              const line = document.createElement('div'), choice = document.createElement('button')
              line.className = 'cdx-model-favorite-row'; choice.type = 'button'; choice.className = 'cdx-model-favorite-choice'
              choice.setAttribute('role', 'menuitem')
              choice.addEventListener('click', () => item.data.row.click())
              const star = starButton(() => removeFavorite(menu, item))
              const color = colorButton(() => item.data.key)
              line.append(choice, star, color)
              item = { line, choice, star, color }; entry.rows.set(data.key, item)
            }
            item.data = data
            if (previous.nextElementSibling !== item.line) previous.after(item.line)
            previous = item.line
            const name = data.group + ' / ' + data.name
            if (item.choice.textContent !== name) item.choice.textContent = name
            item.choice.title = name; item.choice.disabled = data.row.disabled
            item.choice.setAttribute('aria-current', data.row.getAttribute('aria-checked') === 'true' ? 'true' : 'false')
            paint(item.star, data.key, data.name)
            paintColor(item.line, item.color, data.key, data.name)
          }
        }
        if (picker && (!picker.button.isConnected || !picker.popup.isConnected || picker.key !== picker.getKey())) closePalette()
        reconcileOpeningLists()
      }
      function removeControls(row, { star, color }) {
        row.removeAttribute('data-cdx-model-row')
        delete row.dataset.cdxModelColor
        row.style.removeProperty('--cdx-model-tint')
        star.remove(); color.remove(); controls.delete(row)
      }
      function onKeyDown(event) {
        // Focus can remain on the trigger when a picker opens without search.
        const controlled = event.target.matches?.('button[aria-expanded="true"][aria-controls]')
          && document.getElementById(event.target.getAttribute('aria-controls'))
        const list = controlled && controlled.matches(modelPane) && controlled.querySelector(modelList)
        if (list) openingLists.get(list)?.finish()
        if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return
        const target = event.target
        if (picker?.popup.contains(target)) {
          const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
            : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
            : event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0
          if (event.key === 'Escape' || step) {
            event.preventDefault(); event.stopPropagation()
            if (event.key === 'Escape') closePalette(true)
            else {
              const choices = [...picker.popup.querySelectorAll('button')]
              choices[(choices.indexOf(target) + step + choices.length) % choices.length].focus()
            }
          }
          return
        }
        if (event.shiftKey) return
        if (event.key === 'Enter' && target.matches?.('.cdx-model-favorite-choice:not(:disabled)')) {
          event.preventDefault(); event.stopPropagation()
          if (!event.repeat) target.click()
          return
        }
        const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
        if (!direction && event.key !== 'F2' && event.key !== 'F3') return
        const controlledId = target.matches?.('[role="searchbox"][aria-controls]') ? target.getAttribute('aria-controls') : null
        const menu = controlledId ? document.getElementById(controlledId) : target.closest?.('[role="menu"]')
        if (!menu || menu.hidden) return
        const nativeRows = [...menu.querySelectorAll(rowSelector)].filter(row => controls.has(row) && !row.disabled)
        if (!nativeRows.length) return
        const search = findModelSearch(menu)
        const favorites = [...menu.querySelectorAll('.cdx-model-favorite-choice:not(:disabled)')]
        const fromControl = target.matches('.cdx-model-star,.cdx-model-color')
        const choice = fromControl ? (target.matches('.cdx-model-color') ? target.previousElementSibling?.previousElementSibling : target.previousElementSibling)
          : target === search ? document.getElementById(search.getAttribute('aria-activedescendant')) : target
        const rows = [...favorites, ...nativeRows]
        const index = rows.indexOf(choice)
        if (event.key === 'F2' || event.key === 'F3') {
          if (index < 0) return
          const control = event.key === 'F2' ? choice.nextElementSibling : choice.nextElementSibling?.nextElementSibling
          if (!control?.matches('.cdx-model-star,.cdx-model-color')) return
          event.preventDefault(); event.stopPropagation()
          if (!event.repeat) control.click()
          return
        }
        // In search mode the host tracks only its own rows. Intercept steps
        // into/out of favorites and let the host handle ordinary search steps.
        // Without search the host already navigates role=menuitem buttons.
        const next = rows[index < 0 ? (direction > 0 ? 0 : rows.length - 1) : (index + direction + rows.length) % rows.length]
        const toFavorite = favorites.includes(next)
        if (!fromControl && (!search || (!toFavorite && !favorites.includes(choice)) || (target !== search && index < 0))) return
        event.preventDefault(); event.stopPropagation()
        next.focus()
        if (search && !toFavorite) search.focus()
      }
      const schedule = () => { if (!scheduled) { scheduled = true; queueMicrotask(() => { scheduled = false; reconcile() }) } }
      const observer = new MutationObserver(records => {
        if (records.some(record => record.type === 'attributes' ? record.target.matches(rowSelector)
          : [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 && (node.matches?.(changedNodeSelector) || node.querySelector?.(changedNodeSelector))))) schedule()
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked', 'disabled', 'data-cdx-model-key'] })
      const onStorage = event => {
        if (event.key === storageKey || event.key === null) { favorites = readFavorites(); schedule() }
        if (event.key === colorStorageKey || event.key === null) { colors = readColors(); closePalette(true); schedule() }
      }
      window.addEventListener('storage', onStorage)
      document.addEventListener('keydown', onKeyDown, true)
      reconcile()
      return () => {
        stopped = true; observer.disconnect(); window.removeEventListener('storage', onStorage); css.remove()
        document.removeEventListener('keydown', onKeyDown, true)
        closePalette()
        for (const opening of openingLists.values()) opening?.finish()
        openingLists.clear()
        for (const [row, actions] of controls) removeControls(row, actions)
        for (const { section } of menus.values()) section.remove()
      }
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot }, ({ provider, model, placement }) => {
          const trigger = placement === 'trigger'
          const group = provider.name?.trim() || provider.id
          const label = trigger && group ? group + '/' + model.name : model.name
          const option = placement === 'option' ? { 'data-cdx-model-key': JSON.stringify([provider.id, model.id]), 'data-cdx-model-name': model.name, 'data-cdx-model-group': group } : null
          if (!model.badge) return option ? h('span', option, label) : label
          // A single slot replaces the whole label, so keep the native badge in each placement.
          const badge = h('span', { style: { flex: 'none' } }, h(Tag, { tone: model.badge.tone }, ctx.locale.resolveText(model.badge.text)))
          const name = h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, label)
          return h('span', { ...option, style: badgeLayout }, ...(trigger ? [badge, ' ', name] : [name, ' ', badge]))
        })), 'model-group-label: composer label')
        ctx.effect(() => installFavorites(ctx), 'model-group-label: model favorites')
      },
    }
  },
})
