window.__ModuleLoader__.load({
  id: 'dsh-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'settings.memory'
    const API = '/memory/api'

    const zh = {
      nav: '记忆',
      title: '长期记忆',
      intro: '一个可以看、可以改、可以带走的记忆库。每一条都是一个 Markdown 文件。',
      tabs: '记忆视图',
      tabOverview: '概览',
      tabEntries: '条目',
      tabMerges: '合并记录',
      tabConflicts: '冲突与待确认',
      tabDeletions: '删除记录',
      tabLedger: '注入台账',
      loading: '读取中…',
      retry: '重试',
      panelFailed: '这个面板渲染失败：{message}。其他标签页仍然可用。',
      failedLine: '读取失败：{message}',
      unavailable: '这台 Host 没有开放记忆设置页接口。',
      rootLine: '记忆库：{path}',
      hostLine: '机器标识：{host}',
      kindRule: '规则',
      kindPreference: '偏好',
      kindDecision: '决策',
      kindLesson: '踩坑',
      kindFact: '事实',
      kindProject: '项目',
      kindDigest: '会话',
      active: '生效',
      candidate: '待确认',
      superseded: '已取代',
      archived: '已归档',
      conflictsCount: '冲突',
      deletionsCount: '硬删',
      audit: '审计',
      git: '版本历史',
      gitOn: 'git 可用',
      gitOff: '纯文件模式',
      budget: '注入预算',
      budgetLine: '上次注入 {used} / {total} 字',
      budgetNone: '还没有注入记录',
      budgetWhere: '（{session} 第 {turn} 轮，{at}）',
      identity: '我是谁',
      user: '用户',
      chars: '{chars} 字 / 上限 {limit}',
      edit: '编辑',
      save: '保存',
      cancel: '取消',
      empty: '这里还没有内容。',
      saved: '{name} 已保存（{chars} 字）',
      candidates: '待确认',
      candidatesEmpty: '没有待确认的条目。',
      pendingHint: '{count} 条待确认',
      confirm: '确认',
      confirmPriority: '确认并设为',
      archive: '归档',
      restore: '恢复',
      hardDelete: '硬删',
      clickAgain: '再点一次确认',
      detailOpen: '查看',
      detailClose: '收起',
      detailBody: '内容',
      detailProvenance: '来历',
      detailEvents: '审计事件',
      provenanceLine: '{session} · 第 {turn} 轮',
      entriesEmpty: '没有符合条件的条目。',
      filterKind: '类型',
      filterStatus: '状态',
      filterAll: '全部',
      filterQuery: '搜索标题、摘要或标签',
      mergesEmpty: '还没有导入导出记录。',
      mergeEvents: '导入导出记录',
      conflictKeep: '保留本地',
      conflictAdopt: '采用导入内容',
      conflictKept: '已保留本地版本，冲突文件移到了 conflicts/resolved/',
      conflictAdopted: '已采用导入的正文',
      overBudget: '（注入时最多 {budget} 字，超出部分不会进记忆块）',
      typeImport: '导入',
      typeExport: '导出',
      typeConflictOpen: '出现冲突',
      typeConflictResolve: '冲突已处理',
      typeRollback: '回滚',
      rebuildIndex: '重建索引',
      syncNever: '还没有同步过',
      syncLine: '上次同步：{when}（{kind}）',
      syncKindImport: '导入',
      syncKindExport: '导出',
      warningsTitle: '有 {count} 个记忆文件读不出来，已跳过',
      warningsHint: '用 memory_get 或 /memory doctor 看细节，修好文件后重试。',
      importTitle: '导入记忆包',
      importHint: '填一个 tar.gz 包的绝对路径，先看计划再决定是否导入。',
      importPath: '记忆包路径',
      importPlan: '先看计划',
      importRun: '导入',
      importReplace: '覆盖本地同名条目',
      exportLocal: '包含本机条目',
      exportNow: '导出',
      exported: '已导出到 {target}（{count} 条）',
      exportFlat: '导出单文件',
      exportedFlat: '已导出单文件到 {target}（任何模型都能直接读）',
      importPlanLine: '新增 {add} · 快进 {ff} · 相同 {same} · 保留本地 {keep} · 冲突 {conflict}',
      importDone: '导入完成：{applied} 项，冲突 {conflicts} 个（导入前已备份）',
      backups: '备份',
      backupsEmpty: '没有备份。',
      backupNow: '立即备份',
      backupDone: '已备份：{name}',
      restoreBackup: '用这个备份覆盖当前记忆库',
      restoreWarning: '覆盖前会先把当前记忆库备份一份。',
      restored: '已用 {name} 覆盖当前记忆库',
      conflicts: '冲突文件',
      conflictsEmpty: '没有冲突文件。',
      conflictLine: '{id} @ {host}',
      deletionsEmpty: '没有硬删记录。真删掉的条目不会自己回来：硬删前会自动备份，需要的话到合并记录页用那个备份覆盖当前记忆库。',
      tombTitle: '条目',
      tombKind: '类型',
      tombHost: '机器',
      tombAt: '删除时间',
      ledgerEmpty: '还没有注入记录。',
      ledgerTurns: '{turns} 轮',
      ledgerUsed: '预算 {used}/{total}',
      ledgerEntries: '{n} 条',
      ledgerSkipped: '{n} 条被省略',
      ledgerTurn: '第 {turn} 轮',
      ledgerBlock: '块 sha',
      ledgerChannel: '通道',
      turnFailed: '注入失败：{error}',
      skippedLine: '{path}（{reason}）',
      reasonBudget: '预算不足',
      reasonWindow: '超出窗口',
      lastMergeLine: '最近合并：{type} · {at}',
      lastMergeNone: '还没有导入导出',
      actionFailed: '操作失败：{message}',
      actionDone: '已完成',
    }

    const en = {
      nav: 'Memory',
      title: 'Long-term memory',
      intro: 'A memory library you can read, edit and carry away. Every entry is a Markdown file.',
      tabs: 'Memory views',
      tabOverview: 'Overview',
      tabEntries: 'Entries',
      tabMerges: 'Merges',
      tabConflicts: 'Conflicts & pending',
      tabDeletions: 'Deletions',
      tabLedger: 'Injection ledger',
      loading: 'Loading…',
      retry: 'Retry',
      panelFailed: 'This panel failed to render: {message}. The other tabs still work.',
      failedLine: 'Could not read: {message}',
      unavailable: 'This Host does not expose the memory settings API.',
      rootLine: 'Library: {path}',
      hostLine: 'Machine: {host}',
      kindRule: 'Rules',
      kindPreference: 'Preferences',
      kindDecision: 'Decisions',
      kindLesson: 'Lessons',
      kindFact: 'Facts',
      kindProject: 'Projects',
      kindDigest: 'Sessions',
      active: 'Active',
      candidate: 'Pending',
      superseded: 'Superseded',
      archived: 'Archived',
      conflictsCount: 'Conflicts',
      deletionsCount: 'Deleted',
      audit: 'Audit',
      git: 'Version history',
      gitOn: 'git available',
      gitOff: 'plain files',
      budget: 'Injection budget',
      budgetLine: 'Last injection used {used} of {total} chars',
      budgetNone: 'No injection recorded yet',
      budgetWhere: '({session}, turn {turn}, {at})',
      identity: 'Who I am',
      user: 'User',
      chars: '{chars} of {limit} chars',
      edit: 'Edit',
      save: 'Save',
      cancel: 'Cancel',
      empty: 'Nothing here yet.',
      saved: '{name} saved ({chars} chars)',
      candidates: 'Pending',
      candidatesEmpty: 'Nothing is waiting for confirmation.',
      pendingHint: '{count} pending',
      confirm: 'Confirm',
      confirmPriority: 'Confirm as',
      archive: 'Archive',
      restore: 'Restore',
      hardDelete: 'Delete forever',
      clickAgain: 'Click again to confirm',
      detailOpen: 'Show',
      detailClose: 'Collapse',
      detailBody: 'Body',
      detailProvenance: 'Provenance',
      detailEvents: 'Audit events',
      provenanceLine: '{session} · turn {turn}',
      entriesEmpty: 'No entries match the filter.',
      filterKind: 'Kind',
      filterStatus: 'Status',
      filterAll: 'All',
      filterQuery: 'Search titles, summaries or tags',
      mergesEmpty: 'No import or export yet.',
      mergeEvents: 'Imports and exports',
      conflictKeep: 'Keep local',
      conflictAdopt: 'Adopt imported',
      conflictKept: 'Kept the local copy; the conflict file moved to conflicts/resolved/',
      conflictAdopted: 'Adopted the imported body',
      overBudget: ' (only the first {budget} chars reach the memory block)',
      typeImport: 'Import',
      typeExport: 'Export',
      typeConflictOpen: 'Conflict raised',
      typeConflictResolve: 'Conflict resolved',
      typeRollback: 'Rollback',
      rebuildIndex: 'Rebuild index',
      syncNever: 'Never synced',
      syncLine: 'Last synced: {when} ({kind})',
      syncKindImport: 'import',
      syncKindExport: 'export',
      warningsTitle: '{count} memory files could not be read and were skipped',
      warningsHint: 'Read the details with memory_get or /memory doctor, then try again.',
      importTitle: 'Import a memory package',
      importHint: 'Point at a .tar.gz package, preview the plan, then decide.',
      importPath: 'Package path',
      importPlan: 'Preview plan',
      importRun: 'Import',
      importReplace: 'Replace local entries of the same id',
      exportLocal: 'Include local entries',
      exportNow: 'Export',
      exported: 'Exported to {target} ({count} entries)',
      exportFlat: 'Export one file',
      exportedFlat: 'Wrote one readable file to {target}',
      importPlanLine: 'new {add} · fast-forward {ff} · identical {same} · keep local {keep} · conflict {conflict}',
      importDone: 'Imported {applied} items, {conflicts} conflicts (backed up first)',
      backups: 'Backups',
      backupsEmpty: 'No backups.',
      backupNow: 'Back up now',
      backupDone: 'Backed up: {name}',
      restoreBackup: 'Overwrite this library with the backup',
      restoreWarning: 'The current library is backed up first.',
      restored: 'Library replaced from {name}',
      conflicts: 'Conflict files',
      conflictsEmpty: 'No conflict files.',
      conflictLine: '{id} @ {host}',
      deletionsEmpty: 'Nothing was deleted for good. A hard delete takes a backup first; to bring something back, restore that backup from the merges tab.',
      tombTitle: 'Entry',
      tombKind: 'Kind',
      tombHost: 'Machine',
      tombAt: 'Deleted at',
      ledgerEmpty: 'No injections recorded yet.',
      ledgerTurns: '{turns} turns',
      ledgerUsed: 'Budget {used}/{total}',
      ledgerEntries: '{n} entries',
      ledgerSkipped: '{n} skipped',
      ledgerTurn: 'Turn {turn}',
      ledgerBlock: 'Block sha',
      ledgerChannel: 'Channel',
      turnFailed: 'Injection failed: {error}',
      skippedLine: '{path} ({reason})',
      reasonBudget: 'out of budget',
      reasonWindow: 'outside window',
      lastMergeLine: 'Last merge: {type} · {at}',
      lastMergeNone: 'No import or export yet',
      actionFailed: 'Action failed: {message}',
      actionDone: 'Done',
    }

    // --- data -----------------------------------------------------------

    /** One API call; failures surface as thrown errors the panel renders. */
    async function call(path, init) {
      const response = await fetch(`${API}${path}`, {
        headers: { accept: 'application/json' },
        ...init,
      })
      const payload = await response.json().catch(() => undefined)
      if (payload === undefined) {
        // The Host answers unknown paths with the single-page fallback, so a
        // missing API is HTML rather than JSON: say so instead of leaking a
        // status code the reader cannot act on.
        const error = new Error('unavailable')
        error.code = response.status === 404 ? 'unavailable' : 'unreadable'
        throw error
      }
      if (payload.ok !== true) throw new Error(payload.error ?? `${response.status}`)
      return payload.data
    }

    /** Event names arrive as audit types; the page never prints them raw. */
    function eventType(t, type) {
      return {
        import: t('typeImport'),
        export: t('typeExport'),
        conflict_open: t('typeConflictOpen'),
        conflict_resolve: t('typeConflictResolve'),
        rollback: t('typeRollback'),
      }[type] ?? type
    }

    /** "上次同步" reads the fields the Host writes, and says so when there are none. */
    function syncedLine(state, t) {
      const imported = state?.lastImportAt
      const exported = state?.lastExportAt
      const at = imported ?? exported
      if (at === undefined || at === null) return h('span', null, t('syncNever'))
      return h('span', null, t('syncLine', {
        when: at,
        kind: imported === undefined ? t('syncKindExport') : t('syncKindImport'),
      }))
    }

    /** A file holds more than the block can carry; say how much gets through. */
    function overBudgetLine(chars, info, t) {
      const budget = info?.budget
      if (budget === undefined || chars <= budget) return null
      return h('span', null, ' ', t('overBudget', { budget }))
    }

    function action(name, body) {
      return call('/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: name, ...body }),
      })
    }

    // --- styles ---------------------------------------------------------

    const LOCAL_CSS = [
      '.dsh-memory-row { transition: background 120ms ease; }',
      '.dsh-memory-row:hover { background: var(--dsw-alias-interactive-bg-hover); }',
      '.dsh-memory button { transition: background 120ms ease; border-radius: 6px; }',
      '.dsh-memory button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }',
      '.dsh-memory [role="tab"] { transition: color 120ms ease; }',
      '.dsh-memory [role="tab"]:hover { color: var(--dsw-alias-label-primary); }',
      '.dsh-memory button:focus-visible,',
      '.dsh-memory [role="tab"]:focus-visible,',
      '.dsh-memory textarea:focus-visible,',
      '.dsh-memory input:focus-visible {',
      '  outline: 2px solid var(--dsw-alias-state-business-primary);',
      '  outline-offset: 2px;',
      '}',
    ].join('\n')

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        maxWidth: '760px',
        color: 'var(--dsw-alias-label-primary)',
      },
      heading: { margin: 0, fontSize: '18px', fontWeight: 600 },
      intro: { margin: 0, fontSize: '13px', color: 'var(--dsw-alias-label-tertiary)' },
      meta: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px 16px',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      mono: { fontFamily: 'var(--ds-font-family-code)', overflowWrap: 'anywhere' },
      tabs: {
        display: 'flex',
        alignItems: 'flex-end',
        gap: '22px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
        overflowX: 'auto',
      },
      tab: {
        position: 'relative',
        background: 'none',
        border: 0,
        padding: '7px 1px 9px',
        font: 'inherit',
        fontSize: '13px',
        lineHeight: '20px',
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-tertiary)',
        whiteSpace: 'nowrap',
      },
      tabActive: { color: 'var(--dsw-alias-label-primary)' },
      marker: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: '-1px',
        height: '2px',
        borderRadius: '2px 2px 0 0',
        background: 'var(--dsw-alias-label-primary)',
      },
      panel: { display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '2px' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' },
      card: {
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      cardLabel: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
      cardValue: { fontSize: '16px', fontWeight: 600 },
      warn: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: '8px 10px',
        borderRadius: '8px',
        border: '0.5px solid var(--dsw-alias-state-warn-primary)',
        color: 'var(--dsw-alias-state-warn-primary)',
        fontSize: '12px',
        lineHeight: '18px',
      },
      warnList: { margin: 0, paddingLeft: '18px', fontFamily: 'var(--ds-font-family-code)' },
      row: {
        borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
        padding: '10px 0',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      rowHead: { display: 'flex', alignItems: 'baseline', gap: '8px', justifyContent: 'space-between' },
      rowTitle: { fontSize: '14px', overflowWrap: 'anywhere' },
      rowSub: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      faint: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
      actions: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '2px' },
      button: {
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '20px',
        padding: '2px 10px',
        borderRadius: '6px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      buttonDanger: { color: 'var(--dsw-alias-state-error-primary)' },
      input: {
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '20px',
        padding: '3px 8px',
        borderRadius: '6px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        minWidth: 0,
      },
      field: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
      bar: {
        height: '6px',
        borderRadius: '3px',
        background: 'var(--dsw-alias-border-l2)',
        overflow: 'hidden',
      },
      barFill: { height: '100%', background: 'var(--dsw-alias-state-business-primary)' },
      error: { fontSize: '13px', color: 'var(--dsw-alias-state-error-primary)' },
      errorBox: {
        border: '1px solid var(--dsw-alias-state-error-primary)',
        borderRadius: '8px',
        padding: '10px 12px',
        margin: '8px 0',
      },
      notice: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary)' },
      body: {
        whiteSpace: 'pre-wrap',
        fontFamily: 'var(--ds-font-family-code)',
        fontSize: '12px',
        lineHeight: '18px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        margin: 0,
        overflowWrap: 'anywhere',
      },
      muted: { color: 'var(--dsw-alias-label-tertiary)' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: { textAlign: 'left', padding: '6px 8px 6px 0', color: 'var(--dsw-alias-label-tertiary)', fontWeight: 500 },
      td: { padding: '6px 8px 6px 0', borderTop: '0.5px solid var(--dsw-alias-border-l2)', verticalAlign: 'top' },
    }

    // --- primitives -----------------------------------------------------

    function Button({ label, onClick, danger, disabled }) {
      return h('button', {
        type: 'button',
        style: danger ? { ...styles.button, ...styles.buttonDanger } : styles.button,
        onClick,
        disabled: disabled === true,
      }, label)
    }

    function Card({ label, value, hint }) {
      return h('div', { style: styles.card },
        h('div', { style: styles.cardLabel }, label),
        h('div', { style: styles.cardValue }, value),
        hint ? h('div', { style: styles.faint }, hint) : null)
    }

    function Bar({ used, total }) {
      const ratio = total > 0 ? Math.min(1, used / total) : 0
      return h('div', { style: styles.bar },
        h('div', { style: { ...styles.barFill, width: `${Math.round(ratio * 100)}%` } }))
    }

    /** A two-step button: dangerous actions need the second click. */
    function ConfirmButton({ label, again, onClick, danger, disabled }) {
      const [armed, setArmed] = React.useState(false)
      React.useEffect(() => {
        if (!armed) return undefined
        const timer = setTimeout(() => setArmed(false), 4000)
        return () => clearTimeout(timer)
      }, [armed])
      return h(Button, {
        label: armed ? again : label,
        danger: danger === true || armed,
        disabled,
        onClick: () => {
          if (!armed) {
            setArmed(true)
            return
          }
          setArmed(false)
          onClick()
        },
      })
    }

    /**
     * Fetch one endpoint. A retry re-runs the request without unmounting the
     * panel, and the previous payload stays on screen while it loads, so an
     * action never blanks the page it was taken from.
     */
    function useApi(path, tick = 0) {
      const [state, setState] = React.useState({ status: 'loading' })
      const [nonce, setNonce] = React.useState(0)
      React.useEffect(() => {
        let live = true
        setState(previous => (previous.status === 'ready' ? previous : { status: 'loading' }))
        call(path)
          .then((data) => {
            if (live) setState({ status: 'ready', data })
          })
          .catch((error) => {
            if (live) setState({ status: 'error', error })
          })
        return () => { live = false }
      }, [path, nonce, tick])
      return [state, () => setNonce(value => value + 1)]
    }

    /** One action plus the busy flag and the sentence describing its result. */
    function useAction(t) {
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const run = (name, body, describe, after) => {
        setBusy(true)
        setNotice(null)
        action(name, body)
          .then((data) => {
            setNotice({ ok: true, text: typeof describe === 'function' ? describe(data) : (data?.text ?? t('actionDone')) })
            for (const callback of [after].flat()) {
              if (typeof callback === 'function') callback(data)
            }
          })
          .catch((error) => setNotice({ ok: false, text: t('actionFailed', { message: error.message }) }))
          .finally(() => setBusy(false))
      }
      return { busy, notice, run }
    }

    function Panel({ state, t, onRetry, children }) {
      if (state.status === 'loading') return h('p', { style: styles.faint }, t('loading'))
      if (state.status === 'error') {
        const unavailable = state.error?.code === 'unavailable'
        return h('div', null,
          h('p', { style: styles.error },
            unavailable ? t('unavailable') : t('failedLine', { message: state.error?.message ?? '' })),
          unavailable ? null : h(Button, { label: t('retry'), onClick: onRetry }))
      }
      return children(state.data)
    }

    function Notice({ notice }) {
      if (notice === null) return null
      return h('p', { style: notice.ok ? styles.notice : styles.error, role: 'status' }, notice.text)
    }

    // A panel that throws must not take the whole settings page down: React
    // unmounts the subtree on an uncaught render error, which reads as an empty
    // pane. Each panel sits inside this boundary and reports its own failure.
    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
        this.reset = this.reset.bind(this)
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[dsh-memory] panel render failed', error)
        }
      }

      reset() {
        this.setState({ error: null })
      }

      render() {
        const { error } = this.state
        const t = this.props.t
        if (error === null) return this.props.children
        return h('div', { style: styles.errorBox, role: 'alert' },
          h('p', { style: styles.error }, t('panelFailed', { message: error?.message ?? String(error) })),
          h(Button, { label: t('retry'), onClick: this.reset }))
      }
    }

    // --- tabs -----------------------------------------------------------

    function Overview({ t, kindLabel, tick }) {
      const [state, retry] = useApi('/overview', tick)
      const { busy, notice, run } = useAction(t)
      const [editing, setEditing] = React.useState(null)
      const [draft, setDraft] = React.useState('')

      const saveSingleton = (name) => {
        run('writeSingleton', { name, text: draft, confirm: true },
          data => t('saved', { name: t(name), chars: data?.chars ?? 0 }),
          () => { setEditing(null); retry() })
      }

      return h(Panel, { state, t, onRetry: retry }, (data) => {
        const budget = data.budget ?? {}
        const counts = data.counts ?? {}
        const pendingByKind = {}
        for (const candidate of data.candidates ?? []) {
          pendingByKind[candidate.kind] = (pendingByKind[candidate.kind] ?? 0) + 1
        }
        const lastMerge = data.lastMerge ?? null
        return h('div', { style: styles.panel },
          h('div', { style: styles.meta },
            h('span', null, t('rootLine', { path: data.root })),
            h('span', null, t('hostLine', { host: data.host }))),

          (data.warnings ?? []).length === 0
            ? null
            : h('div', { style: styles.warn },
              h('div', null, t('warningsTitle', { count: data.warnings.length })),
              h('ul', { style: styles.warnList },
                (data.warnings ?? []).slice(0, 5).map((line, index) => h('li', { key: index }, line))),
              h('div', null, t('warningsHint'))),

          h('div', { style: styles.grid },
            Object.entries(counts).map(([kind, count]) => {
              const pending = pendingByKind[kind] ?? 0
              return h(Card, {
                key: kind,
                label: kindLabel(kind),
                value: String(count),
                hint: pending > 0 ? t('pendingHint', { count: pending }) : undefined,
              })
            }),
            h(Card, { key: '__active', label: t('active'), value: String(data.active ?? 0) }),
            h(Card, { key: '__cand', label: t('candidate'), value: String((data.candidates ?? []).length) })),

          h('div', { style: styles.grid },
            h(Card, { key: '__sup', label: t('superseded'), value: String(data.superseded ?? 0) }),
            h(Card, { key: '__arch', label: t('archived'), value: String(data.archived ?? 0) }),
            h(Card, { key: '__conf', label: t('conflictsCount'), value: String(data.conflicts ?? 0) }),
            h(Card, { key: '__del', label: t('deletionsCount'), value: String(data.deletions ?? 0) }),
            h(Card, { key: '__audit', label: t('audit'), value: String(data.audit?.seq ?? 0) }),
            h(Card, { key: '__git', label: t('git'), value: data.git?.available === true ? t('gitOn') : t('gitOff') })),

          h('div', null,
            h('div', { style: styles.rowSub }, t('budget')),
            h('div', { style: styles.faint },
              budget.used === null || budget.used === undefined
                ? t('budgetNone')
                : h('span', null,
                  t('budgetLine', { used: budget.used, total: budget.total }),
                  budget.session === null || budget.session === undefined
                    ? null
                    : h('span', null, ' ',
                      t('budgetWhere', {
                        session: String(budget.session).slice(-8),
                        turn: budget.turn ?? 0,
                        at: budget.at ?? '',
                      })))),
            h(Bar, { used: budget.used ?? 0, total: budget.total ?? 1 })),

          h('div', { style: styles.meta },
            h('span', null, lastMerge === null
              ? t('lastMergeNone')
              : t('lastMergeLine', { type: eventType(t, lastMerge.type), at: lastMerge.at ?? '' })),
            syncedLine(data.syncState, t)),

          ['identity', 'user'].map((name) => h('div', { key: name },
            h('div', { style: styles.rowHead },
              h('div', { style: styles.rowSub }, t(name)),
              editing === name
                ? null
                : h(Button, {
                  label: t('edit'),
                  onClick: () => { setEditing(name); setDraft(data[name]?.text ?? '') },
                })),
            editing === name
              ? h('div', null,
                h('textarea', {
                  style: { ...styles.input, width: '100%', minHeight: '72px', resize: 'vertical' },
                  value: draft,
                  onChange: event => setDraft(event.target.value),
                  'aria-label': t(name),
                }),
                h('div', { style: styles.actions },
                  h(ConfirmButton, {
                    label: t('save'),
                    again: t('clickAgain'),
                    onClick: () => saveSingleton(name),
                  }),
                  h(Button, { label: t('cancel'), onClick: () => setEditing(null) })),
                h('div', { style: styles.faint },
                  t('chars', { chars: Array.from(draft).length, limit: data[name]?.limit ?? 250 }),
                  overBudgetLine(Array.from(draft).length, data[name], t)))
              : h('div', null,
                h('p', { style: styles.body }, data[name]?.text === '' ? t('empty') : data[name]?.text),
                h('div', { style: styles.faint },
                  t('chars', { chars: data[name]?.chars ?? 0, limit: data[name]?.limit ?? 250 }),
                  overBudgetLine(data[name]?.chars ?? 0, data[name], t))))),

          (data.candidates ?? []).length === 0
            ? h('p', { style: styles.faint }, t('candidatesEmpty'))
            : h('div', null,
              h('div', { style: styles.rowSub }, t('candidates')),
              data.candidates.map(item => h('div', { key: item.id, style: styles.row, className: 'dsh-memory-row' },
                h('div', { style: styles.rowHead },
                  h('span', { style: styles.rowTitle }, item.title),
                  h('span', { style: styles.faint }, kindLabel(item.kind))),
                h('div', { style: { ...styles.faint, ...styles.mono } }, item.id),
                h('div', { style: styles.actions },
                  h(Button, {
                    label: t('confirm'),
                    disabled: busy,
                    onClick: () => run('confirm', { id: item.id }, undefined, retry),
                  }))))),

          h('div', { style: styles.actions },
            h(Button, { label: t('rebuildIndex'), disabled: busy, onClick: () => run('rebuildIndex', {}, undefined, retry) }),
            h(Button, {
              label: t('backupNow'),
              disabled: busy,
              onClick: () => run('backup', {}, data2 => t('backupDone', { name: data2?.backup?.name ?? '' }), retry),
            }),
            h(Button, {
              label: t('exportNow'),
              disabled: busy,
              onClick: () => run('export', {},
                result => t('exported', { target: result?.target ?? '', count: result?.count ?? 0 }),
                retry),
            })),

          h(Notice, { notice }))
      })
    }

    function EntryDetail({ t, id }) {
      const [state, retry] = useApi(`/entry?id=${encodeURIComponent(id)}`)
      const provenance = (data) => {
        if (data.provenance === null || data.provenance === undefined) return t('empty')
        const where = t('provenanceLine', {
          session: data.provenance.session ?? '',
          turn: data.provenance.turn ?? 0,
        })
        return data.provenance.quote ? `${where}\n${data.provenance.quote}` : where
      }
      return h(Panel, { state, t, onRetry: retry }, data => h('div', { style: styles.panel },
        h('div', { style: styles.rowSub }, t('detailProvenance')),
        h('p', { style: styles.body }, provenance(data)),
        h('div', { style: styles.rowSub }, t('detailBody')),
        h('p', { style: styles.body }, data.body === '' ? t('empty') : data.body),
        h('div', { style: styles.rowSub }, t('detailEvents')),
        (data.events ?? []).length === 0
          ? h('p', { style: styles.faint }, t('empty'))
          : (data.events ?? []).map((event, index) => h('div', {
            key: `${event.at ?? ''}-${index}`,
            style: { ...styles.faint, ...styles.mono },
          }, `${event.at ?? ''} · ${event.type ?? ''}`))))
    }

    function Entries({ t, kindLabel, tick }) {
      const [kind, setKind] = React.useState('')
      const [status, setStatus] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [applied, setApplied] = React.useState('')
      const [open, setOpen] = React.useState(null)
      const { busy, notice, run } = useAction(t)
      React.useEffect(() => {
        const timer = setTimeout(() => setApplied(query), 250)
        return () => clearTimeout(timer)
      }, [query])
      const params = new URLSearchParams()
      if (kind !== '') params.set('kind', kind)
      if (status !== '') params.set('status', status)
      if (applied.trim() !== '') params.set('q', applied.trim())
      params.set('includeArchived', '1')
      const [state, retry] = useApi(`/entries?${params.toString()}`, tick)

      const kinds = ['rule', 'preference', 'decision', 'lesson', 'fact', 'project', 'digest']
      const statuses = ['active', 'candidate', 'superseded', 'archived']

      return h(Panel, { state, t, onRetry: retry }, (data) => h('div', { style: styles.panel },
        h('div', { style: styles.actions },
          h('label', { style: styles.field }, t('filterKind'),
            h('select', {
              style: styles.input,
              value: kind,
              onChange: event => setKind(event.target.value),
            }, h('option', { value: '' }, t('filterAll')),
              kinds.map(item => h('option', { key: item, value: item }, kindLabel(item))))),
          h('label', { style: styles.field }, t('filterStatus'),
            h('select', {
              style: styles.input,
              value: status,
              onChange: event => setStatus(event.target.value),
            }, h('option', { value: '' }, t('filterAll')),
              statuses.map(item => h('option', { key: item, value: item }, t(item))))),
          h('input', {
            style: { ...styles.input, flex: '1 1 160px' },
            type: 'search',
            value: query,
            placeholder: t('filterQuery'),
            'aria-label': t('filterQuery'),
            onChange: event => setQuery(event.target.value),
          })),

        (data.rows ?? []).length === 0
          ? h('p', { style: styles.faint }, t('entriesEmpty'))
          : (data.rows ?? []).map(row => h('div', { key: row.id, style: styles.row, className: 'dsh-memory-row' },
            h('div', { style: styles.rowHead },
              h('span', { style: styles.rowTitle }, row.title),
              h('span', { style: styles.faint },
                [kindLabel(row.kind), row.priority ?? null, t(row.status)].filter(Boolean).join(' · '))),
            h('div', { style: styles.rowSub }, row.summary),
            h('div', { style: { ...styles.faint, ...styles.mono } }, row.id),
            h('div', { style: styles.actions },
              h(Button, {
                label: open === row.id ? t('detailClose') : t('detailOpen'),
                onClick: () => setOpen(open === row.id ? null : row.id),
              }),
              row.status === 'candidate'
                ? h(Button, {
                  label: t('confirm'),
                  disabled: busy,
                  onClick: () => run('confirm', { id: row.id }, undefined, retry),
                })
                : null,
              row.status === 'archived'
                ? h(Button, {
                  label: t('restore'),
                  disabled: busy,
                  onClick: () => run('restore', { id: row.id }, undefined, retry),
                })
                : h(Button, {
                  label: t('archive'),
                  disabled: busy,
                  onClick: () => run('archive', { id: row.id }, undefined, retry),
                }),
              h(ConfirmButton, {
                label: t('hardDelete'),
                again: t('clickAgain'),
                danger: true,
                disabled: busy,
                onClick: () => run(
                  'hardDelete',
                  { id: row.id, confirm: true },
                  () => t('actionDone'),
                  retry,
                ),
              })),
            open === row.id ? h(EntryDetail, { t, id: row.id }) : null)),

        h(Notice, { notice })))
    }

    function Merges({ t, tick }) {
      const [state, retry] = useApi('/merges', tick)
      const { busy, notice, run } = useAction(t)
      const [source, setSource] = React.useState('')
      const [plan, setPlan] = React.useState(null)
      const [replace, setReplace] = React.useState(false)
      const [includeLocal, setIncludeLocal] = React.useState(false)

      return h(Panel, { state, t, onRetry: retry }, (data) => h('div', { style: styles.panel },
        h('div', { style: styles.actions },
          h(Button, {
            label: t('exportNow'),
            disabled: busy,
            onClick: () => run('export', { includeLocal },
              result => t('exported', { target: result?.target ?? '', count: result?.count ?? 0 }),
              retry),
          }),
          h('label', { style: styles.field },
            h('input', {
              type: 'checkbox',
              checked: includeLocal,
              onChange: event => setIncludeLocal(event.target.checked),
            }),
            t('exportLocal')),
          h(Button, {
            label: t('exportFlat'),
            disabled: busy,
            onClick: () => run('export', { flat: true },
              result => t('exportedFlat', { target: result?.target ?? '' }),
              retry),
          }),
          h(Button, {
            label: t('backupNow'),
            disabled: busy,
            onClick: () => run('backup', {}, result => t('backupDone', { name: result?.backup?.name ?? '' }), retry),
          })),

        h('div', null,
          h('div', { style: styles.rowSub }, t('importTitle')),
          h('p', { style: styles.faint }, t('importHint')),
          h('div', { style: styles.actions },
            h('input', {
              style: { ...styles.input, flex: '1 1 240px' },
              type: 'text',
              value: source,
              placeholder: t('importPath'),
              'aria-label': t('importPath'),
              onChange: (event) => { setSource(event.target.value); setPlan(null) },
            }),
            h(Button, {
              label: t('importPlan'),
              disabled: busy || source.trim() === '',
              onClick: () => {
                setPlan(null)
                run('importPlan', { source: source.trim() }, () => t('actionDone'), setPlan)
              },
            })),
          plan === null
            ? null
            : h('div', null,
              h('div', { style: { ...styles.faint, ...styles.mono } },
                t('importPlanLine', {
                  add: plan?.plan?.counts?.add ?? 0,
                  ff: plan?.plan?.counts['fast-forward'] ?? 0,
                  same: plan?.plan?.counts.identical ?? 0,
                  keep: plan?.plan?.counts['keep-local'] ?? 0,
                  conflict: plan?.plan?.counts.conflict ?? 0,
                })),
              h('div', { style: styles.actions },
                h('label', { style: styles.field },
                  h('input', {
                    type: 'checkbox',
                    checked: replace,
                    onChange: event => setReplace(event.target.checked),
                  }),
                  t('importReplace')),
                h(ConfirmButton, {
                  label: t('importRun'),
                  again: t('clickAgain'),
                  onClick: () => run('import', { source: source.trim(), mode: replace ? 'replace' : 'merge', confirm: true },
                    result => t('importDone', {
                      applied: result?.applied ?? 0,
                      conflicts: result?.conflicts ?? 0,
                    }),
                    () => { setPlan(null); retry() }),
                })))),

        h('div', { style: styles.rowSub }, t('mergeEvents')),
        (data.events ?? []).length === 0
          ? h('p', { style: styles.faint }, t('mergesEmpty'))
          : (data.events ?? []).map((event, index) => h('div', { key: `${event.at ?? ''}-${index}`, style: styles.row, className: 'dsh-memory-row' },
            h('div', { style: styles.rowHead },
              h('span', { style: styles.rowTitle }, eventType(t, event.type)),
              h('span', { style: styles.faint }, String(event.at ?? ''))),
            event.detail === null || event.detail === undefined
              ? null
              : h('div', { style: styles.rowSub }, String(event.detail)),
            event.host === null || event.host === undefined
              ? null
              : h('div', { style: { ...styles.faint, ...styles.mono } }, String(event.host)))),

        h('div', { style: styles.rowSub }, t('backups')),
        (data.backups ?? []).length === 0
          ? h('p', { style: styles.faint }, t('backupsEmpty'))
          : (data.backups ?? []).map(item => h('div', { key: item.name, style: styles.row, className: 'dsh-memory-row' },
            h('div', { style: styles.rowHead },
              h('span', { style: { ...styles.rowTitle, ...styles.mono } }, item.name),
              h('span', { style: styles.faint }, String(item.at ?? ''))),
            h('div', { style: styles.faint }, t('restoreWarning')),
            h('div', { style: styles.actions },
              h(ConfirmButton, {
                label: t('restoreBackup'),
                again: t('clickAgain'),
                danger: true,
                onClick: () => run('restoreBackup', { name: item.name, confirm: true },
                  () => t('restored', { name: item.name }),
                  retry),
              })))),

        h(Notice, { notice })))
    }

    function Conflicts({ t, kindLabel, tick }) {
      const [entriesState, retryEntries] = useApi('/entries?status=candidate', tick)
      const [mergesState, retryMerges] = useApi('/merges', tick)
      const { busy, notice, run } = useAction(t)
      const [open, setOpen] = React.useState(null)

      const resolve = (file, choice) => run(
        'conflictResolve',
        { file, choice, confirm: true },
        result => result?.text ?? (choice === 'keep' ? t('conflictKept') : t('conflictAdopted')),
        [retryMerges, retryEntries],
      )

      const conflictRow = item => h('div', { key: item.name, style: styles.row, className: 'dsh-memory-row' },
        h('div', { style: { ...styles.faint, ...styles.mono } }, item.name),
        h('div', { style: styles.rowSub }, t('conflictLine', { id: item.id ?? item.name, host: item.host ?? '' })),
        h('div', { style: styles.faint }, String(item.at ?? '')),
        h('div', { style: styles.actions },
          h(Button, { label: t('conflictKeep'), disabled: busy, onClick: () => resolve(item.name, 'keep') }),
          h(ConfirmButton, {
            label: t('conflictAdopt'),
            again: t('clickAgain'),
            danger: true,
            disabled: busy,
            onClick: () => resolve(item.name, 'adopt'),
          })))

      const candidateRow = row => h('div', { key: row.id, style: styles.row, className: 'dsh-memory-row' },
        h('div', { style: styles.rowHead },
          h('span', { style: styles.rowTitle }, row.title),
          h('span', { style: styles.faint }, [kindLabel(row.kind), row.priority ?? null].filter(Boolean).join(' · '))),
        h('div', { style: styles.rowSub }, row.summary),
        h('div', { style: { ...styles.faint, ...styles.mono } }, row.id),
        h('div', { style: styles.actions },
          h(Button, {
            label: open === row.id ? t('detailClose') : t('detailOpen'),
            onClick: () => setOpen(open === row.id ? null : row.id),
          }),
          h(Button, {
            label: t('confirm'),
            disabled: busy,
            onClick: () => run('confirm', { id: row.id }, undefined, retryEntries),
          }),
          row.kind === 'rule'
            ? ['P0', 'P1', 'P2'].map(priority => h(Button, {
              key: priority,
              label: t('confirmPriority') + ' ' + priority,
              disabled: busy,
              onClick: () => run('confirm', { id: row.id, priority }, undefined, retryEntries),
            }))
            : null,
          h(Button, {
            label: t('archive'),
            disabled: busy,
            onClick: () => run('archive', { id: row.id }, undefined, retryEntries),
          })),
        open === row.id ? h(EntryDetail, { t, id: row.id }) : null)

      const list = (state, retry, emptyText, readRows, renderRow) => h(Panel, { state, t, onRetry: retry }, (data) => {
        const items = readRows(data)
        if (items.length === 0) return h('p', { style: styles.faint }, emptyText)
        return h('div', null, items.map(renderRow))
      })

      return h('div', { style: styles.panel },
        h('div', { style: styles.rowSub }, t('conflicts')),
        list(mergesState, retryMerges, t('conflictsEmpty'), data => data.conflicts ?? [], conflictRow),
        h('div', { style: styles.rowSub }, t('candidates')),
        list(entriesState, retryEntries, t('candidatesEmpty'), data => data.rows ?? [], candidateRow),
        h(Notice, { notice }))
    }

    function Deletions({ t, kindLabel, tick }) {
      const [state, retry] = useApi('/deletions', tick)
      return h(Panel, { state, t, onRetry: retry }, (data) => ((data.rows ?? []).length === 0
        ? h('p', { style: styles.faint }, t('deletionsEmpty'))
        : h('table', { style: styles.table },
          h('thead', null, h('tr', null,
            h('th', { style: styles.th }, t('tombTitle')),
            h('th', { style: styles.th }, t('tombKind')),
            h('th', { style: styles.th }, t('tombHost')),
            h('th', { style: styles.th }, t('tombAt')))),
          h('tbody', null, (data.rows ?? []).map(row => h('tr', { key: row.id },
            h('td', { style: styles.td },
              h('div', { style: styles.rowTitle }, row.title ?? row.id),
              h('div', { style: { ...styles.faint, ...styles.mono } }, row.id)),
            h('td', { style: styles.td }, row.kind === null ? '—' : kindLabel(row.kind)),
            h('td', { style: styles.td }, row.host ?? '—'),
            h('td', { style: styles.td }, String(row.at ?? ''))))))))
    }

    function Ledger({ t, tick }) {
      const [state, retry] = useApi('/ledger', tick)
      const [open, setOpen] = React.useState(null)
      return h(Panel, { state, t, onRetry: retry }, (data) => ((data.sessions ?? []).length === 0
        ? h('p', { style: styles.faint }, t('ledgerEmpty'))
        : h('div', { style: styles.panel }, (data.sessions ?? []).map(session => h('div', { key: session.session, style: styles.row, className: 'dsh-memory-row' },
          h('div', { style: styles.rowHead },
            h('span', { style: { ...styles.rowTitle, ...styles.mono } }, String(session.session).slice(-8)),
            h('span', { style: styles.faint }, t('ledgerTurns', { turns: session.turns }))),
          h('div', { style: styles.faint },
            [String(session.at ?? ''),
              t('ledgerUsed', { used: session.used ?? 0, total: session.total ?? 0 }),
              t('ledgerEntries', { n: session.entries })].join(' · ')),
          h('div', { style: styles.actions },
            h(Button, {
              label: open === session.session ? t('detailClose') : t('detailOpen'),
              onClick: () => setOpen(open === session.session ? null : session.session),
            })),
          open === session.session ? h(LedgerSession, { t, session: session.session }) : null)))))
    }

    function LedgerSession({ t, session }) {
      const [state, retry] = useApi(`/ledger?session=${encodeURIComponent(session)}`)
      const reason = (value) => {
        if (value === 'budget') return t('reasonBudget')
        if (value === 'window') return t('reasonWindow')
        return String(value ?? '')
      }
      return h(Panel, { state, t, onRetry: retry }, (data) => ((data.turns ?? []).length === 0
        ? h('p', { style: styles.faint }, t('ledgerEmpty'))
        : h('div', { style: styles.panel }, (data.turns ?? []).map((turn, index) => {
          // A failed injection has no budget, no entries and no block hash: showing
          // zeros for them would read as a turn that carried nothing.
          const failed = turn.error !== null && turn.error !== undefined
          return h('div', {
            key: `${turn.turn ?? 'x'}-${index}`,
            style: styles.row, className: 'dsh-memory-row',
          },
            h('div', { style: styles.rowHead },
              h('span', { style: styles.rowTitle }, t('ledgerTurn', { turn: turn.turn ?? 0 })),
              failed
                ? null
                : h('span', { style: styles.faint }, t('ledgerUsed', { used: turn.used ?? 0, total: turn.total ?? 0 }))),
            failed
              ? h('div', { style: styles.error }, t('turnFailed', { error: turn.error }))
              : h('div', null,
                h('div', { style: styles.faint },
                  [t('ledgerEntries', { n: (turn.entries ?? []).length }),
                    t('ledgerSkipped', { n: (turn.skipped ?? []).length })].join(' · ')),
                h('div', { style: { ...styles.faint, ...styles.mono } },
                  `${t('ledgerBlock')} ${String(turn.blockSha ?? '').slice(0, 16)} · ${t('ledgerChannel')} ${turn.channel ?? ''}`),
                (turn.entries ?? []).map((entry, at) => h('div', {
                  key: `${entry.path ?? entry.sha ?? at}`,
                  style: { ...styles.faint, ...styles.mono },
                }, `${entry.path ?? ''} · ${entry.chars ?? 0}`)),
                (turn.skipped ?? []).map((entry, at) => h('div', {
                  key: `skip-${entry.path ?? at}`,
                  style: { ...styles.faint, ...styles.mono },
                }, t('skippedLine', { path: entry.path ?? '', reason: reason(entry.reason) })))))
        }))))
    }

    // --- section --------------------------------------------------------

    function MemorySection({ t }) {
      const [tab, setTab] = React.useState('overview')
      const [visited, setVisited] = React.useState({ overview: true })
      // One counter per tab: coming back to a panel refetches it, so a hidden
      // panel never shows data from before the last change.
      const [ticks, setTicks] = React.useState({})
      const kindLabel = kind => ({
        rule: t('kindRule'),
        preference: t('kindPreference'),
        decision: t('kindDecision'),
        lesson: t('kindLesson'),
        fact: t('kindFact'),
        project: t('kindProject'),
        digest: t('kindDigest'),
      })[kind] ?? kind

      const tabs = [
        { id: 'overview', label: t('tabOverview') },
        { id: 'entries', label: t('tabEntries') },
        { id: 'merges', label: t('tabMerges') },
        { id: 'conflicts', label: t('tabConflicts') },
        { id: 'deletions', label: t('tabDeletions') },
        { id: 'ledger', label: t('tabLedger') },
      ]

      const refs = React.useRef({})
      const select = (id) => {
        setTab(id)
        setVisited((previous) => {
          if (previous[id] === true) {
            setTicks(current => ({ ...current, [id]: (current[id] ?? 0) + 1 }))
            return previous
          }
          return { ...previous, [id]: true }
        })
      }
      const onKeyDown = (event) => {
        const index = tabs.findIndex(item => item.id === tab)
        let next = null
        if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length]
        else if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length]
        else if (event.key === 'Home') next = tabs[0]
        else if (event.key === 'End') next = tabs[tabs.length - 1]
        if (next === null) return
        event.preventDefault()
        select(next.id)
        const node = refs.current[next.id]
        if (node !== undefined && typeof node.focus === 'function') node.focus()
      }

      const panels = {
        overview: () => h(Overview, { t, kindLabel, tick: ticks.overview ?? 0 }),
        entries: () => h(Entries, { t, kindLabel, tick: ticks.entries ?? 0 }),
        merges: () => h(Merges, { t, tick: ticks.merges ?? 0 }),
        conflicts: () => h(Conflicts, { t, kindLabel, tick: ticks.conflicts ?? 0 }),
        deletions: () => h(Deletions, { t, kindLabel, tick: ticks.deletions ?? 0 }),
        ledger: () => h(Ledger, { t, tick: ticks.ledger ?? 0 }),
      }

      return h('div', { style: styles.root, className: 'dsh-memory' },
        h('style', null, LOCAL_CSS),
        h('h2', { style: styles.heading }, t('title')),
        h('p', { style: styles.intro }, t('intro')),
        h('div', { style: styles.tabs, role: 'tablist', 'aria-label': t('tabs'), onKeyDown },
          tabs.map(item => h('button', {
            key: item.id,
            ref: (node) => { refs.current[item.id] = node },
            id: `memory-tab-${item.id}`,
            type: 'button',
            role: 'tab',
            'aria-selected': tab === item.id,
            'aria-controls': `memory-panel-${item.id}`,
            tabIndex: tab === item.id ? 0 : -1,
            style: tab === item.id ? { ...styles.tab, ...styles.tabActive } : styles.tab,
            onClick: () => select(item.id),
          }, item.label, tab === item.id ? h('span', { style: styles.marker }) : null))),
        // A visited panel stays mounted so switching tabs does not throw away
        // an expanded entry or refetch what is already on screen.
        tabs.map(item => (visited[item.id] === true
          ? h('div', {
            key: item.id,
            id: `memory-panel-${item.id}`,
            role: 'tabpanel',
            'aria-labelledby': `memory-tab-${item.id}`,
            hidden: tab !== item.id,
          }, h(PanelBoundary, { t }, panels[item.id]()))
          : null)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        const Section = (props) => h(PanelBoundary, {
          t: typeof props?.t === 'function' ? props.t : t,
        }, h(MemorySection, props))
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'memory: settings dictionaries')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'memory',
          order: 50,
          label: () => t('nav'),
          locale: NS,
        }, Section))
      },
    }
  },
})
