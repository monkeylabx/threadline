// Declarative V35 prototype fixtures and inline SVG icons (no business logic).
export const CHANNELS = [
  { id: "product", name: "产品研发", members: 18, agents: 2, unread: 1 },
  { id: "client", name: "客户端体验", members: 9, agents: 1, unread: 4 },
  { id: "security", name: "安全与合规", members: 6, agents: 1, unread: 0 },
  { id: "release", name: "发布协调", members: 12, agents: 1, unread: 0 },
];

export const DMS = [
  { id: "dm-meng", name: "孟青", initials: "孟", color: "var(--tl-color-identity-plum, #7D5A8E)" },
  { id: "dm-zhou", name: "周一鸣", initials: "周", color: "var(--tl-color-identity-clay, #99654A)" },
];

export const PUBLISH_TARGETS = ["#产品研发", "#客户端体验"];

export const INITIAL_MESSAGES = {
  product: [
    {
      id: "m1",
      author: "孟青",
      initials: "孟",
      color: "var(--tl-color-identity-plum, #7D5A8E)",
      time: "10:18",
      body: "桌面端离线恢复还有一个问题：网络回来以后，旧的同步进程可能会覆盖新状态。",
    },
    {
      id: "m2",
      author: "周一鸣",
      initials: "周",
      color: "var(--tl-color-identity-clay, #99654A)",
      time: "10:21",
      body: "同意。建议把 Run Lease 和消息同步分开，Runtime 使用 fencing token。",
    },
    {
      id: "m3",
      author: "Atlas",
      isAgent: true,
      time: "10:22",
      body: "我可以根据上方两条消息建立一个排查任务，仅读取这两条授权消息，不读取频道其他历史。",
      action: { type: "start", label: "建立任务", meta: "范围：2 条消息 · locald" },
    },
    {
      id: "m4",
      author: "Atlas",
      isAgent: true,
      time: "10:25",
      body: "ENG-248 已暂停，等待你确认 3 个旧缓存文件的删除范围。",
      action: { type: "approval", label: "查看审批", meta: "ENG-248 · 一次性路径授权" },
    },
  ],
  client: [
    {
      id: "c1",
      author: "林嘉",
      initials: "林",
      color: "var(--tl-color-identity-slate, #315B76)",
      time: "09:42",
      body: "新版左侧紧凑布局搭配居中悬浮岛输入框，日常聊消息和派发任务层次更清楚。",
    },
    {
      id: "c2",
      author: "孟青",
      initials: "孟",
      color: "var(--tl-color-identity-plum, #7D5A8E)",
      time: "09:45",
      body: "赞同，左下角个人状态保持克制，待办列表两行排布也一目了然。",
    },
  ],
  security: [
    {
      id: "s1",
      author: "周一鸣",
      initials: "周",
      color: "var(--tl-color-identity-clay, #99654A)",
      time: "昨天 18:10",
      body: "Capability Grant 的过期时间默认保持 15 分钟，撤权后下一动作必须立即拒绝。",
    },
  ],
  release: [
    {
      id: "r1",
      author: "林嘉",
      initials: "林",
      color: "var(--tl-color-identity-slate, #315B76)",
      time: "昨天 16:05",
      body: "Slice A 桌面端验收前先把主会话界面和输入框手感打磨顺手。",
    },
  ],
};

export const INITIAL_WORKS = [
  {
    id: "w1",
    title: "离线恢复状态机排查",
    updated: "10:28",
    workspace: "~/ai/threadline",
    publishedTo: null,
    turns: [
      {
        role: "user",
        time: "10:22",
        body: "基于 #产品研发 里孟青和周一鸣提到的两条消息，帮我检查 locald 离线恢复时 fencing token 的校验顺序。",
      },
      {
        role: "agent",
        time: "10:24",
        body: "已定位到根因：SyncRunner::apply_batch 在重连恢复时先写入了本地游标，再比对 lease_epoch。若旧同步协程在切网前挂起，恢复后会用旧 epoch 覆写新状态。",
        artifact: {
          file: "crates/locald/src/sync_runner.rs",
          title: "将 lease_epoch 校验前移至写事务入口",
          added: 38,
          removed: 12,
          checks: "14/14 单元测试通过",
          preview: [
            { type: "ctx", text: "  pub fn apply_batch(&mut self, batch: SyncBatch) -> Result<Applied> {" },
            { type: "del", text: "-   self.cursor.advance(batch.end_seq)?;" },
            { type: "add", text: "+   self.lease.verify_epoch(batch.fencing_epoch)?;" },
            { type: "add", text: "+   self.cursor.advance_checked(batch.end_seq, batch.fencing_epoch)?;" },
            { type: "ctx", text: "    Ok(Applied::from(batch))" },
          ],
        },
      },
    ],
  },
  {
    id: "w2",
    title: "Desktop 输入框交互规范",
    updated: "昨天",
    workspace: "~/ai/threadline",
    publishedTo: "#客户端体验",
    turns: [
      {
        role: "user",
        time: "昨天 17:40",
        body: "总结一下新版输入框的交互规范，确认后我再发到 #客户端体验 评审。",
      },
      {
        role: "agent",
        time: "昨天 17:41",
        body: "已整理成 3 条要点：浅色/深色对比度 ≥ 4.5:1、居中 760px 最佳阅读宽、以及显式上下文作用域交互。确认无误后可随时发布。",
        artifact: {
          file: "docs/design/composer-spec.md",
          title: "桌面端输入框与显式上下文交互说明",
          added: 62,
          removed: 8,
          checks: "设计 Token 校验通过",
          preview: [
            { type: "add", text: "+ ## 显式上下文边界" },
            { type: "add", text: "+ - 普通频道消息与 Agent 派发严格区分，不隐式读取完整频道历史。" },
            { type: "add", text: "+ - 高影响本地操作统一通过一次性 Capability Grant 审批执行。" },
          ],
        },
      },
    ],
  },
];

export const INITIAL_TODOS = [
  {
    id: "t1",
    code: "ENG-248",
    kind: "approval",
    kindLabel: "路径授权",
    title: "缓存文件删除路径授权",
    source: "#产品研发",
    sourceChannelId: "product",
    actor: "Atlas · 本地 Runtime",
    time: "10:25",
    decision: null,
    scopeLabel: "一次性路径删除授权",
    summary: "ENG-248 在执行离线恢复清理时已自动暂停。Atlas 申请删除以下 3 个过期缓存文件以解除锁冲突；批准后仅对这 3 个精确路径生效一次，执行完成自动回收权限。",
    entries: [
      { path: "~/.threadline/cache/sync-v1.wal", tag: "删除", tone: "danger" },
      { path: "~/.threadline/cache/sync-v1.shm", tag: "删除", tone: "danger" },
      { path: "~/.threadline/cache/stale-cursor.json", tag: "删除", tone: "danger" },
    ],
    footnote: "仅授权上述 3 个精确路径，不会开放上级目录或其他工作区访问权。",
    primaryLabel: "批准一次",
    secondaryLabel: "拒绝",
  },
  {
    id: "t2",
    code: "ENG-241",
    kind: "deliverable",
    kindLabel: "Diff 验收",
    title: "同步游标修复 Diff 验收",
    source: "#客户端体验",
    sourceChannelId: "client",
    actor: "Atlas · 本地 Runtime",
    time: "09:50",
    decision: null,
    scopeLabel: "成果验收 · 本地分支",
    summary: "Atlas 已在隔离工作树中完成 locald 乱序重连修复并通过全部 14 项单元测试。请审阅本次变更文件清单，确认成果后才会进入你的待发布列表（不会自动合并或推送）。",
    entries: [
      { path: "crates/locald/src/sync_runner.rs", tag: "+38 / -12", tone: "diff" },
      { path: "crates/locald/tests/reconnect_epoch.rs", tag: "+64 / -0", tone: "diff" },
    ],
    footnote: "确认成果仅标记任务验收通过，不会自动创建提交或向频道广播。",
    primaryLabel: "确认成果",
    secondaryLabel: "退回修订",
  },
];

export const ICONS = {
  search: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  plusSm: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  sendUp: '<svg class="v35-icon-md" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  clip: '<svg class="v35-icon-md" viewBox="0 0 24 24" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
  smile: '<svg class="v35-icon-md" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2.5 4 2.5 4-2.5 4-2.5M9 9.5h.01M15 9.5h.01"/></svg>',
  spark: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>',
  sidebar: '<svg class="v35-icon-md" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
  close: '<svg class="v35-icon-md" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  shield: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  checkCircle: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/></svg>',
  lock: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  arrowUpRight: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M8 7h9v9"/></svg>',
  folder: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>',
  file: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  check: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  chevron: '<svg class="v35-icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
};
