# 移动端 P2P 消息弹窗优化计划

## 📋 任务概述

**问题**: 手机 H5 端接收 P2P 消息时的弹窗 UI 设计不够美观，影响用户体验。

**目标**: 优化移动端 P2P 相关的消息通知和弹窗设计，使其更加美观、易用且符合移动端交互习惯。

**范围**: 
- P2P 文件传输确认弹窗 (`TransferConfirmModal`)
- P2P 分享确认弹窗 (`ShareDialog`)
- P2P 传输进度浮层 (`TransferProgress`)
- Toast 通知样式 (`react-hot-toast`)

---

## 🔍 现状分析

### 当前实现

#### 1. TransferConfirmModal (文件接收确认)
**位置**: `packages/client/src/components/modals/TransferConfirmModal.tsx`

**当前设计**:
- 居中弹窗，白色背景
- 圆角 2xl (16px)
- 顶部图标 + 标题 + 描述
- 文件信息展示区域
- 双按钮布局（拒绝/接受）
- 底部提示文字

**问题**:
- 移动端按钮过小（py-3 仅 12px）
- 文字对比度在移动端不够明显
- 缺少触摸反馈效果
- 弹窗在移动端显得过大，占据过多屏幕空间

#### 2. ShareDialog (分享确认)
**位置**: `packages/client/src/components/modals/ShareDialog.tsx`

**当前设计**:
- 与 TransferConfirmModal 类似结构
- 显示 recipientCount（接收者数量）

**问题**:
- 同样存在移动端适配问题
- 缺少视觉层次感

#### 3. TransferProgress (传输进度)
**位置**: `packages/client/src/components/transfer/TransferProgress.tsx`

**当前设计**:
- 右上角固定浮层
- 可拖拽移动
- 显示步骤条、进度条、状态文字
- 宽度 288px (w-72)

**问题**:
- 移动端位置可能遮挡重要内容
- 尺寸在手机上过大
- 缺少移动端优化的手势交互

#### 4. Toast 配置
**位置**: `packages/client/src/main.tsx`

**当前配置**:
```tsx
<Toaster
  position="top-center"
  toastOptions={{
    className: 'shadow-lg rounded-full font-medium text-sm',
    duration: 3000,
  }}
/>
```

**问题**:
- 圆角过大（rounded-full）在移动端显得突兀
- 位置 top-center 在刘海屏手机上可能被遮挡
- 缺少移动端专用的样式优化

---

## 🎯 优化方案

### 方案一: 移动端专用弹窗组件 (推荐)

创建移动端优化的弹窗组件，保持桌面端不变。

#### 1. 创建 MobileTransferConfirmModal

**设计要点**:
- **底部弹出**: 使用底部滑入动画，符合移动端习惯
- **全屏宽度**: 宽度 100%，圆角仅在上部 (rounded-t-2xl)
- **大按钮**: 触摸区域至少 48px，增加 py-4
- **视觉层次**: 
  - 使用渐变背景增加质感
  - 图标使用渐变色彩
  - 文件信息卡片使用更明显的背景色
- **动画**: 从底部滑入 (slide-up)，持续 300ms
- **手势**: 支持下拉关闭

**伪代码结构**:
```tsx
// MobileTransferConfirmModal.tsx
<div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm">
  <div 
    className="absolute bottom-0 left-0 right-0 animate-slide-up"
    onTouchStart={handleSwipeDown}
  >
    {/* 拖拽指示条 */}
    <div className="mx-auto mt-2 h-1 w-12 rounded-full bg-gray-300" />
    
    {/* 内容区域 */}
    <div className="rounded-t-3xl bg-white p-6">
      {/* 图标 + 标题 */}
      <div className="mb-6 text-center">
        <div className="gradient-icon">...</div>
        <h3 className="text-xl font-bold">收到视频分享</h3>
      </div>
      
      {/* 文件信息卡片 - 更明显的背景 */}
      <div className="rounded-xl bg-indigo-50 p-4">
        {/* 文件详情 */}
      </div>
      
      {/* 大按钮 */}
      <div className="mt-6 flex gap-3">
        <button className="flex-1 rounded-xl border-2 border-gray-200 py-4 text-base font-bold">
          拒绝
        </button>
        <button className="flex-1 rounded-xl bg-indigo-600 py-4 text-base font-bold text-white">
          接受
        </button>
      </div>
    </div>
  </div>
</div>
```

#### 2. 创建 MobileShareDialog

类似 MobileTransferConfirmModal 的设计模式，但内容适配分享场景。

#### 3. 优化 MobileTransferProgress

**设计要点**:
- **位置调整**: 改为底部固定，避免遮挡视频
- **尺寸缩小**: 宽度自适应，内边距减小
- **简化信息**: 移动端只显示关键信息（步骤 + 百分比）
- **可折叠**: 支持点击最小化为小圆点

#### 4. 优化 Toast 样式

**配置更新**:
```tsx
// main.tsx
<Toaster
  position="bottom-center"  // 改为底部，避免刘海屏遮挡
  toastOptions={{
    className: 'shadow-lg rounded-xl font-medium text-sm md:rounded-full',
    duration: 3000,
    style: {
      marginBottom: 'env(safe-area-inset-bottom)',  // 适配安全区
      maxWidth: '90vw',  // 限制最大宽度
    }
  }}
/>
```

---

### 方案二: 响应式改造现有组件

改造现有组件，使其在移动端自动适配。

**优点**: 
- 代码复用率高
- 维护成本低

**缺点**:
- 逻辑复杂度增加
- 可能引入响应式判断的闪烁问题

**实现方式**:
使用 Tailwind 的响应式前缀 `md:` 来控制不同屏幕尺寸的样式。

```tsx
// TransferConfirmModal.tsx - 响应式改造
<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
  {/* 移动端：底部全宽，桌面端：居中卡片 */}
  <div className="
    animate-fade-in
    w-full max-w-md
    md:mx-4 md:rounded-2xl  /* 桌面端 */
    rounded-t-3xl           /* 移动端 */
    bg-white p-6 shadow-2xl
  ">
    {/* 移动端显示拖拽条 */}
    <div className="md:hidden mx-auto mb-4 h-1 w-12 rounded-full bg-gray-300" />
    
    {/* 按钮：移动端更大 */}
    <button className="py-3 md:py-4 text-sm md:text-base">
      ...
    </button>
  </div>
</div>
```

---

## 📁 文件变更清单

### 方案一 (推荐)

#### 新增文件
```
packages/client/src/components/modals/
├── MobileTransferConfirmModal.tsx    # 移动端文件接收确认
└── MobileShareDialog.tsx              # 移动端分享确认

packages/client/src/components/transfer/
└── MobileTransferProgress.tsx         # 移动端传输进度
```

#### 修改文件
```
packages/client/src/components/room/P2POverlay.tsx
- 添加移动端组件的条件渲染

packages/client/src/main.tsx
- 更新 Toaster 配置

packages/client/src/index.css
- 添加移动端动画（slide-up）
```

### 方案二

#### 修改文件
```
packages/client/src/components/modals/TransferConfirmModal.tsx
packages/client/src/components/modals/ShareDialog.tsx
packages/client/src/components/transfer/TransferProgress.tsx
packages/client/src/main.tsx
packages/client/src/index.css
```

---

## 🎨 设计规范

### 颜色
- **主色**: indigo-600 (#4f46e5)
- **成功**: emerald-500 (#10b981)
- **警告**: amber-500 (#f59e0b)
- **错误**: rose-500 (#f43f5e)
- **背景**: 白色 + 渐变遮罩

### 间距
- **移动端内边距**: p-6 (24px)
- **按钮高度**: py-4 (16px) 最小
- **元素间距**: gap-3 (12px)

### 圆角
- **移动端弹窗**: rounded-t-3xl (24px，仅顶部)
- **按钮**: rounded-xl (12px)
- **卡片**: rounded-xl (12px)

### 动画
```css
/* 底部滑入 */
@keyframes slide-up {
  from {
    transform: translateY(100%);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

/* 持续时间 */
--duration-mobile-modal: 300ms;
--ease-mobile: cubic-bezier(0.2, 0.8, 0.2, 1);
```

### 触摸目标
- 最小尺寸: 48×48px
- 按钮间距: 12px

---

## 📝 实施步骤

### 阶段一: 准备工作 (30分钟)
1. 在 `index.css` 添加移动端动画
2. 更新 `main.tsx` 的 Toaster 配置
3. 创建移动端组件目录结构

### 阶段二: 创建移动端组件 (2小时)
1. 实现 `MobileTransferConfirmModal`
   - 底部滑入动画
   - 拖拽指示条
   - 大按钮设计
   - 文件信息卡片
   
2. 实现 `MobileShareDialog`
   - 复用 MobileTransferConfirmModal 的结构
   - 适配分享场景的内容

3. 实现 `MobileTransferProgress`
   - 底部固定位置
   - 简化信息展示
   - 可折叠功能

### 阶段三: 集成到现有系统 (1小时)
1. 修改 `P2POverlay.tsx`
   - 添加移动端组件的条件渲染
   - 使用 `md:hidden` 和 `md:block` 切换
   
2. 测试响应式切换
   - 确保桌面端不受影响
   - 验证移动端显示正确

### 阶段四: 测试与优化 (1小时)
1. 在不同尺寸手机上测试
2. 验证触摸交互
3. 检查动画性能
4. 调整细节（间距、颜色等）

---

## ✅ 验收标准

### 功能验收
- [ ] 移动端弹窗从底部滑入
- [ ] 弹窗支持点击遮罩关闭
- [ ] 按钮触摸区域 ≥ 48px
- [ ] Toast 显示在底部，不被刘海屏遮挡
- [ ] 传输进度在移动端显示正常

### 视觉验收
- [ ] 弹窗设计美观，符合移动端设计规范
- [ ] 动画流畅，无卡顿
- [ ] 颜色、间距、圆角符合设计规范
- [ ] 文字清晰可读，对比度足够

### 兼容性验收
- [ ] iOS Safari 显示正常
- [ ] Android Chrome 显示正常
- [ ] 桌面端保持原有设计不变
- [ ] 不同屏幕尺寸适配良好

---

## 🚀 执行命令

实施完成后，运行以下命令验证:

```bash
# 1. 语法检查
pnpm lint

# 2. 单元测试
pnpm test:unit

# 3. E2E测试（跳过P2P）
pnpm test:no-p2p
```

---

## 💡 额外建议

1. **考虑使用 ActionSheet**: 对于简单的确认操作，可以考虑使用底部操作表替代弹窗
2. **添加震动反馈**: 在关键操作（如接收文件）时添加触觉反馈
3. **深色模式支持**: 考虑为移动端添加深色模式适配
4. **无障碍支持**: 确保弹窗支持屏幕阅读器和键盘导航

---

## 📚 参考资源

- [Ant Design Mobile Toast](https://mobile.ant.design/components/toast)
- [Vant Toast](https://vant-ui.github.io/vant/#/zh-CN/toast)
- [Mobile Toast Design Best Practices](https://www.toptal.com/designers/ux/notification-design)
- [Android Notifications Guidelines](https://developer.android.com/design/ui/mobile/guides/home-screen/notifications)
