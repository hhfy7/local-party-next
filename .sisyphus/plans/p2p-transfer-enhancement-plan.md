# P2P传输增强功能实施计划

## 一、项目概述与目标

### 1.1 背景分析

Local Party Next是一个支持异地同屏观看本地视频的P2P协作工具，其核心价值在于通过WebRTC技术实现视频文件的点对点传输，保护用户隐私（零上传）。当前项目基于WebRTC加WebTorrent的组合架构，已经具备了基础的P2P文件传输能力，但在生产环境使用中暴露出若干需要增强的功能点。

经过对现有代码库的深入分析，我们发现当前的P2P传输实现存在三个主要不足。首先是断点续传功能的缺失：当前实现采用一次性传输模式，网络中断后需要重新开始整个文件传输，这在处理大文件或网络不稳定环境时会造成显著的用户体验问题和带宽浪费。其次是传输校验机制的薄弱：目前仅依赖文件大小对比，无法有效检测传输过程中的数据损坏，可能导致用户观看到损坏的视频内容。第三是NAT穿透能力的局限：在复杂的网络环境下（如对称NAT、企业防火墙后），纯STUN方案可能无法建立P2P连接，导致传输失败。

针对四到五个人的房间使用场景，这些问题的负面影响尤为明显。多人协作环境下网络状况更加复杂，任何单点的传输失败都会影响整个观看体验。因此，实施这三项增强功能对于提升产品的可用性和可靠性至关重要。

### 1.2 核心目标

本计划旨在实现三大核心功能的增强，同时保持系统架构的简洁性和可维护性。具体目标如下：

断点续传功能的实现需要在浏览器端持久化存储传输进度，支持跨会话恢复。具体而言，需要记录每个传输任务的已完成分块索引、已接收字节数、校验和状态等信息，在连接中断或页面刷新后能够从断点处继续传输。该功能应当对用户透明，自动检测并恢复未完成的传输，同时提供手动控制接口允许用户暂停和恢复传输。

TURN服务器支持的目标是解决NAT和防火墙环境下的连接穿透问题。根据RFC 8445标准，ICE框架支持多种候选类型，其中TURN中继候选能够确保在无法建立直接P2P连接时的传输可用性。实现目标是配置多重TURN服务器（自建Coturn加第三方服务作为兜底），在保持低延迟的直接连接优先策略的同时，提供可靠的连接成功率保障。

分块MD5校验功能需要在传输过程中实时验证数据完整性。我们采用分级校验策略：接收时使用CRC32进行快速初步检测，块完成后使用MD5进行完整验证，最终传输结束时可选使用SHA-256进行整体确认。这种策略平衡了安全性与性能需求，确保用户接收到的文件与发送方完全一致。

### 1.3 设计原则

在实施这三项功能时，我们遵循以下设计原则以确保方案的可行性和长期可维护性。

最小化复杂度原则要求我们优先使用现有的基础设施和技术栈。对于存储需求，使用IndexedDB作为浏览器端持久化方案，它比localStorage支持更大的存储容量和更丰富的数据结构。对于校验计算，使用Web Crypto API利用硬件加速，在不支持的环境下降级到纯JavaScript实现。避免引入新的重型依赖，保持打包体积的合理增长。

渐进式增强原则意味着每个功能都应当独立实现、测试和部署。断点续传功能可以独立于校验功能运行，TURN服务器配置可以逐步添加到现有连接逻辑中。这种模块化设计允许我们按优先级分阶段交付价值，也便于问题定位和回滚。

向后兼容原则要求所有API和接口保持现有契约不变。增强功能通过可选参数启用，默认行为与当前实现一致。状态管理扩展现有结构而非替换，确保遗留代码无需修改即可正常工作。

性能优先原则指导我们在实现校验和存储功能时必须考虑对传输性能的影响。校验计算采用异步方式，不阻塞数据接收；存储操作采用批量写入，减少IO次数；检查点采用增量更新，只记录变化的状态信息。

## 二、技术架构设计

### 2.1 整体架构

整体架构采用分层设计思想，将P2P传输功能划分为传输层、状态层和持久化层三个层次，每个层次职责明确，层间通过良好定义的接口通信。

传输层由WebRTC DataChannel承担，负责实际的数据传输工作。该层处理连接建立、流控、拥塞控制等底层网络问题，为上层提供可靠或不可靠的数据通道抽象。在增强方案中，传输层需要支持分块传输协议，在每个数据块中携带校验信息和元数据，支持请求重传特定分块。

状态层是连接传输层和持久化层的桥梁，包含三个核心管理器组件。CheckpointManager负责管理传输检查点的创建、更新和恢复；ChecksumVerifier负责校验和的计算和验证；TurnConfigProvider负责动态获取和缓存TURN服务器配置。这些管理器组件通过事件机制相互协作，当传输状态发生变化时触发相应的持久化和校验操作。

持久化层使用IndexedDB作为底层存储引擎。相比localStorage，IndexedDB支持更大的存储容量（通常数百MB到数GB）、支持索引查询、支持事务操作，非常适合存储传输检查点和校验和状态。在浏览器不支持IndexedDB的情况下，应当降级到localStorage并限制存储量。

```
┌─────────────────────────────────────────────────────────────────┐
│                        前端架构                                   │
├─────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ useP2PTransfer │  │ CheckpointManager │  │ ChecksumVerifier  │  │
│  │    (核心Hook)   │  │   (断点续传管理)   │  │   (校验计算)      │  │
│  └──────┬───────┘  └──────┬───────┘  └──────────┬───────────┘  │
│         │                 │                      │              │
│         └─────────────────┼──────────────────────┘              │
│                           ▼                                      │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              WebRTC DataChannel (传输层)                  │   │
│  └─────────────────────────────────────────────────────────┘   │
├─────────────────────────────────────────────────────────────────┤
│                        后端架构                                   │
├─────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │  p2pHandler  │  │ TurnConfig   │  │ SignalingService     │  │
│  │ (信令处理)    │  │ (TURN配置)    │  │ (信令服务)           │  │
│  └──────────────┘  └──────────────┘  └──────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### 2.2 核心模块职责

#### 2.2.1 CheckpointManager

CheckpointManager是断点续传功能的核心组件，负责传输进度的持久化存储和恢复。其主要职责包括四个方面：首先是保存检查点，将传输状态序列化后存储到IndexedDB；其次是加载检查点，根据传输ID读取之前保存的状态；第三是删除检查点，在传输完成后清理过期数据；第四是查询待恢复传输，列出所有未完成的传输任务供用户选择。

检查点的存储采用增量更新策略。每次只写入发生变化的状态字段，避免每次传输状态变化都进行全量写入。存储操作在后台异步执行，不阻塞主线程和传输流程。同时实现检查点压缩功能，定期清理过期的检查点数据，防止存储空间耗尽。

#### 2.2.2 ChecksumVerifier

ChecksumVerifier封装了所有与校验相关的计算逻辑。其核心职责包括计算任意数据的校验和、验证数据与预期校验和是否匹配、批量验证多个数据块。支持的校验算法包括CRC32（用于快速检测）、MD5（用于标准验证）、SHA-256（用于最终完整性确认）。

实现上优先使用Web Crypto API，因为它能够利用CPU的硬件加密加速功能，计算速度比纯JavaScript实现快数倍。在Web Crypto API不可用（如某些老旧浏览器环境）的极端情况下，降级到crypto-js库实现。校验计算采用异步执行，通过队列机制控制并行度，避免大量校验任务同时执行占用过多CPU资源。

#### 2.2.3 TurnConfigProvider

TurnConfigProvider负责动态管理和提供TURN服务器配置。其工作流程如下：首先尝试从后端API获取TURN服务器配置，如果请求失败则使用内置的后备配置；获取到的配置会缓存一段时间（默认一小时），减少网络请求次数；在创建PeerConnection时，将配置转换为浏览器所需的RTCIceServer数组格式。

TURN凭证采用动态生成机制，避免在前端硬编码敏感信息。后端服务根据用户身份和当前时间生成带有效期的临时凭证，凭证通常有效期为一到四小时。这种机制既保证了安全性，又避免了频繁的凭证刷新操作。

### 2.3 数据结构设计

#### 2.3.1 传输检查点数据结构

传输检查点是断点续传功能的数据基础，其结构设计需要平衡存储效率和查询便利性。

```typescript
interface TransferCheckpoint {
  // 传输唯一标识
  transferId: string;
  
  // 文件信息
  fileInfo: {
    name: string;           // 文件名
    size: number;           // 文件总大小（字节）
    mimeType: string;       // MIME类型
    checksum?: string;      // 文件整体校验和（SHA-256）
  };
  
  // 分块信息
  chunkInfo: {
    size: number;           // 单个分块大小
    count: number;          // 总分块数
    checksumAlgorithm: 'MD5' | 'SHA-256';
  };
  
  // 传输进度
  progress: {
    completedChunks: number[];   // 已完成的块索引数组
    totalReceived: number;       // 已接收的总字节数
    lastChunkIndex: number;      // 最后接收的块索引
    startedAt: number;           // 开始时间戳（毫秒）
    updatedAt: number;           // 最后更新时间戳（毫秒）
  };
  
  // 连接信息
  connection: {
    peerId: string;              // 对端节点ID
    roomId: string;              // 房间ID
    transferDirection: 'send' | 'receive';
  };
  
  // 校验和状态
  checksums: {
    [chunkIndex: string]: {
      checksum: string;          // 块校验和（十六进制字符串）
      verified: boolean;         // 是否已验证
      verifiedAt?: number;       // 验证时间戳
    };
  };
}
```

这个数据结构的设计考虑了以下因素：completedChunks使用数组而非范围表示，是因为实际传输中分块的完成顺序可能不连续，特别是在有重传发生时。checksums使用对象映射而非数组，是因为可以只存储已验证的分块，未验证的分块不占用存储空间。

#### 2.3.2 分块传输协议数据结构

分块传输协议定义了数据传输的格式，每个数据块包含足够的信息供接收方验证和处理。

```typescript
interface ChunkMessage {
  // 块基本信息
  chunkIndex: number;       // 块索引
  chunkSize: number;        // 当前块大小
  totalChunks: number;      // 总块数
  
  // 数据载荷
  data: ArrayBuffer;        // 块数据
  
  // 校验信息
  checksum: {
    algorithm: 'CRC32' | 'MD5' | 'SHA-256';
    value: string;          // 校验和（十六进制字符串）
  };
  
  // 元数据
  metadata: {
    transferId: string;     // 传输ID
    timestamp: number;      // 发送时间戳
    isLastChunk: boolean;   // 是否是最后一个块
  };
}

interface ResendRequest {
  transferId: string;
  chunkIndices: number[];
  reason: 'checksum_mismatch' | 'lost' | 'timeout';
}
```

## 三、功能详细设计

### 3.1 断点续传功能

#### 3.1.1 实现原理

断点续传的核心思想是将传输状态持久化，在中断后能够从最后状态恢复。这涉及到三个关键问题：如何表示传输进度、如何存储进度信息、如何从进度信息恢复传输。

传输进度通过已完成的分块索引列表来表示。相比简单的已接收字节数，分块粒度能够更精确地支持重传场景——只需要请求丢失或损坏的分块，而不是从某个字节位置开始重新传输。分块大小根据文件总大小动态调整：小文件使用较小的分块（如64KB）以获得更细粒度的恢复；大文件使用较大的分块（如256KB或512KB）以减少分块数量和存储开销。

进度存储采用IndexedDB作为持久化引擎。选择IndexedDB而非localStorage的原因是：单个检查点的数据量可能达到数十KB，localStorage的5MB限制在累积后可能不够用；IndexedDB支持索引查询，便于按传输ID快速查找；IndexedDB支持事务操作，确保批量写入的原子性。

恢复传输时，首先从IndexedDB加载检查点，验证其有效性（文件信息是否匹配、时间戳是否过期），然后计算需要重新传输的分块（已确认完成的不需要重传），最后向对端发送重传请求。

#### 3.1.2 状态机设计

断点续传涉及多个状态之间的转换，使用状态机模型能够清晰地描述这些转换关系。

```typescript
type ResumeState = 
  | 'idle'                    // 空闲状态，没有进行中的传输
  | 'preparing'               // 准备中，正在恢复检查点
  | 'transferring'            // 传输进行中
  | 'paused'                  // 暂停，用户手动暂停
  | 'resuming'                // 恢复中，正在处理重传请求
  | 'verifying'               // 验证中，正在校验接收的数据
  | 'completed'               // 完成，传输成功结束
  | 'error';                  // 错误，发生不可恢复的错误
```

状态转换规则如下：idle状态可以转换到preparing（新开始传输）或保持idle；preparing状态在准备完成后转换到transferring，如果检查点无效则转换到error；transferring状态可以转换到paused（用户暂停）、verifying（所有数据接收完成）、completed（传输成功）或error（发生错误）；paused状态可以转换到resuming（用户恢复传输）或error；resuming状态在重传处理完成后转换到transferring；verifying状态在验证完成后转换到completed或error；completed和error状态都是终止状态，可以手动重置到idle。

状态转换伴随着相应的副作用操作。转换为transferring时，开始实际的传输流程并启动进度监控；转换为paused时，暂停传输并保存当前状态为检查点；转换为completed时，清理检查点数据并通知用户；转换为error时，保存错误状态供后续诊断。

#### 3.1.3 恢复流程实现

恢复流程是断点续传功能的关键逻辑，需要处理各种边界情况。

```typescript
async function resumeTransfer(transferId: string): Promise<TransferResult> {
  // 步骤一：从IndexedDB加载检查点
  const checkpoint = await checkpointManager.loadCheckpoint(transferId);
  
  // 检查点不存在，无法恢复
  if (!checkpoint) {
    throw new Error('检查点不存在或已过期');
  }
  
  // 步骤二：验证检查点有效性
  const isValid = await validateCheckpoint(checkpoint);
  if (!isValid) {
    // 检查点损坏，删除并通知用户
    await checkpointManager.deleteCheckpoint(transferId);
    throw new Error('检查点已损坏，需要重新传输');
  }
  
  // 步骤三：检查文件是否仍然可用
  const fileStillExists = await checkFileStillExists(checkpoint.fileInfo);
  if (!fileStillExists) {
    await checkpointManager.deleteCheckpoint(transferId);
    throw new Error('源文件已不存在');
  }
  
  // 步骤四：计算需要重新传输的分块
  const missingChunks = calculateMissingChunks(checkpoint);
  
  // 步骤五：建立或恢复P2P连接
  const connection = await ensureConnection(checkpoint.connection);
  
  // 步骤六：发送重传请求
  if (missingChunks.length > 0) {
    await requestResend(transferId, missingChunks);
  }
  
  // 步骤七：更新状态并开始传输
  setResumeState('transferring');
  
  // 记录恢复操作日志
  logTransferEvent('resume', {
    transferId,
    missingChunks: missingChunks.length,
    progress: checkpoint.progress
  });
  
  return {
    success: true,
    missingChunks,
    checkpoint: checkpoint.progress
  };
}
```

validateCheckpoint函数检查检查点的各项属性：transferId格式是否正确、文件信息是否完整、时间戳是否在允许的范围内（默认七天）、分块信息是否合理。checkFileStillExists函数用于发送方恢复传输时检查源文件是否还在原位置。

### 3.2 TURN服务器支持

#### 3.2.1 ICE候选类型与优先级

根据RFC 8445标准，ICE框架定义了多种类型的候选者，每种候选者有不同的优先级和使用场景。

主机候选（host candidate）直接使用本地网络接口的IP地址，优先级最高（126）。这类候选者代表最直接的网络路径，延迟最低，是P2P连接的首选。但在NAT环境或企业防火墙后，主机候选可能无法被外部访问。

服务器反射候选（server reflexive candidate，srflx）通过STUN服务器发现，优先级为100。这类候选者代表NAT公网地址，在锥形NAT环境下可以直接与外部通信。STUN服务器可以使用公共免费服务（如Google的stun.l.google.com:19302），无需认证。

中继候选（relay candidate）通过TURN服务器分配，优先级最低（0）。这类候选者保证能够建立连接，因为所有数据都通过TURN服务器中转。但代价是更高的延迟和服务器带宽消耗。在对称NAT或严格防火墙环境下，中继候选是唯一可行的选择。

优先级计算公式为：priority = (typePreference << 24) + (localPreference << 8) + (256 - componentId)。typePreference由候选类型决定（主机126、服务器反射100、中继0），localPreference用于同类型候选者之间的优先级排序（范围0到65535），componentId表示组件类型（RTP为1，RTCP为2）。

#### 3.2.2 TURN服务器配置方案

针对四到五个人的房间场景，推荐采用多层次的TURN服务器配置策略。

第一层是公共STUN服务器，使用Google提供的免费STUN服务。这些服务器无需认证、没有带宽限制、全球分布，是成本最低的NAT穿透方案。在能够建立直接P2P连接的环境下，STUN服务器发现的公网地址已经足够。

第二层是自托管TURN服务器，使用开源的Coturn软件搭建。自建TURN服务器的优势在于完全控制服务器配置、带宽和安全性，适合对隐私和数据控制有要求的生产环境。推荐使用Coturn配合长期凭证机制（lt-cred-mech）和REST API动态凭证两种认证方式。

第三层是第三方商业TURN服务作为兜底，如Twilio Network Traversal Service或Xirsys。这些服务提供全球分布的TURN服务器，在自建服务器不可用时提供备用方案。商业服务通常按使用量计费，适合作为补充而非主力方案。

```typescript
// 推荐ICE服务器配置
const createIceConfig = (): RTCIceServer[] => {
  return [
    // 第一层：公共STUN服务器
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    
    // 第二层：自托管TURN服务器
    {
      urls: [
        'turn:your-turn-server.com:3478?transport=udp',
        'turn:your-turn-server.com:3478?transport=tcp'
      ],
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    },
    // TLS版本（生产环境推荐）
    {
      urls: 'turns:your-turn-server.com:5349',
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
      transport: 'tcp'
    },
    
    // 第三层：商业TURN服务兜底
    {
      urls: 'turn:global.turn.twilio.com:3478?transport=udp',
      username: twilioUsername,
      credential: twilioCredential
    }
  ];
};
```

#### 3.2.3 Coturn服务器部署

Coturn是最流行的开源TURN服务器实现，支持STUN和TURN协议。以下是生产环境的推荐配置。

基础配置（/etc/turnserver.conf）：

```bash
# 监听配置
listening-port=3478
realm=your-domain.com

# 认证配置（推荐长期凭证机制）
lt-cred-mech
static-auth-secret=your-secret-key

# WebRTC必需
fingerprint

# 网络配置
# 如果服务器在NAT后面，需要指定公网IP
external-ip=203.0.113.1/192.168.1.1

# 中继端口范围
min-port=49152
max-port=65535

# TLS配置（生产环境必需）
tls
cert=/etc/ssl/certs/turn-server.crt
key=/etc/ssl/private/turn-server.key

# 日志配置
Verbose

# 性能优化
# 根据服务器配置调整并发连接数
# max-bps=100000000
```

Docker Compose部署方式简化了服务器部署和运维：

```yaml
version: '3.8'
services:
  coturn:
    image: coturn/coturn:latest
    container_name: coturn-server
    ports:
      - "3478:3478/udp"
      - "3478:3478/tcp"
      - "5349:5349/tcp"  # TLS端口
      - "49152-65535:49152-65535/udp"  # 中继端口范围
    volumes:
      - ./turnserver.conf:/etc/turnserver.conf:ro
      - ./ssl:/etc/ssl:ro
    environment:
      - TURN_SERVER_NAME=your-domain.com
    command: >
      turnserver -c /etc/turnserver.conf
      --log-file=stdout
      --pidfile=/tmp/turnserver.pid
    restart: unless-stopped
```

#### 3.2.4 动态凭证服务

为了安全性考虑，不应该在前端硬编码TURN凭证。推荐使用后端动态生成临时凭证的方案。

凭证生成基于HMAC-SHA1签名。服务端使用共享密钥对用户名（格式为时间戳:用户ID）进行签名，生成 credential。用户名中包含的时间戳决定了凭证的有效期，通常设置为四小时。

```typescript
// 后端凭证服务实现（Node.js Express）
import express from 'express';
import crypto from 'crypto';
import { Request, Response } from 'express';

const app = express();
const TURN_SECRET = process.env.TURN_SECRET!;
const TURN_SERVER_URL = process.env.TURN_SERVER_URL!;

app.post('/api/turn-credentials', (req: Request, res: Response) => {
  const { userId } = req.body;
  
  // 生成四小时有效的临时凭证
  const ttl = 14400;
  const timestamp = Math.floor(Date.now() / 1000) + ttl;
  const username = `${timestamp}:${userId}`;
  
  // HMAC-SHA1签名
  const hmac = crypto.createHmac('sha1', TURN_SECRET);
  hmac.update(username);
  const credential = hmac.digest('base64');
  
  res.json({
    iceServers: [
      {
        urls: `${TURN_SERVER_URL}:3478`,
        username: username,
        credential: credential,
        transport: 'udp'
      },
      {
        urls: `${TURN_SERVER_URL}:3478`,
        username: username,
        credential: credential,
        transport: 'tcp'
      }
    ],
    expiresAt: new Date(timestamp * 1000).toISOString()
  });
});
```

前端获取和使用凭证：

```typescript
class TurnCredentialManager {
  private static credentialCache: {
    iceServers: RTCIceServer[];
    expiresAt: number;
  } | null = null;
  
  static async getIceServers(): Promise<RTCIceServer[]> {
    // 检查缓存是否有效
    if (this.credentialCache && this.credentialCache.expiresAt > Date.now()) {
      return this.credentialCache.iceServers;
    }
    
    // 从服务器获取新凭证
    const response = await fetch('/api/turn-credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: getCurrentUserId() })
    });
    
    if (!response.ok) {
      throw new Error('获取TURN凭证失败');
    }
    
    const data = await response.json();
    
    // 缓存凭证
    this.credentialCache = {
      iceServers: data.iceServers,
      expiresAt: new Date(data.expiresAt).getTime()
    };
    
    return data.iceServers;
  }
}
```

### 3.3 分块MD5校验功能

#### 3.3.1 校验策略设计

数据传输过程中的错误可能来自多种原因：网络传输错误、内存损坏、磁盘错误等。校验机制的目标是及时检测这些错误并触发重传，确保接收方获得的数据与发送方完全一致。

我们采用分级校验策略，在不同阶段使用不同的校验算法，平衡安全性和性能。

第一级是接收时CRC32快速校验。CRC32算法计算速度极快（通常只需要遍历一次数据），能够以极低的开销检测大多数随机错误。在数据到达时先计算CRC32，如果校验失败立即请求重传，不需要等待完整的MD5计算。CRC32的缺点是存在碰撞可能，不能作为最终的安全验证。

第二级是块完成后MD5验证。MD5算法虽然已被发现存在碰撞攻击可能，但对于非恶意环境下的随机错误检测仍然非常有效。MD5校验和为32字节十六进制字符串，计算速度比CRC32慢但仍然可以接受。每个分块接收完成后立即进行MD5验证，验证失败触发重传。

第三级是传输结束SHA-256完整性确认。这是可选的最终验证步骤，使用更安全的SHA-256算法对整个文件计算校验和。SHA-256的计算开销较大，只在传输结束时执行一次。对于高安全要求的场景，这个步骤是必要的；对于一般使用场景，可以跳过以节省时间。

#### 3.3.2 分块大小优化

分块大小的选择影响校验效率和恢复粒度。太大的分块会增加单次重传的开销，太小的分块会增加校验计算的总体开销和存储的检查点大小。

WebRTC DataChannel对单条消息大小有限制（通常为16KB到64KB），需要将大分块分割成多个消息发送。但为了校验的完整性，一个校验块（checksum chunk）应该包含足够多的数据。根据WebTorrent协议的经验和实际测试结果，我们建议的分块大小策略如下：

```typescript
const calculateOptimalChunkSize = (fileSize: number): number => {
  if (fileSize < 10 * 1024 * 1024) {        // 小于10MB
    return 64 * 1024;                        // 64KB分块
  } else if (fileSize < 100 * 1024 * 1024) { // 10MB到100MB
    return 256 * 1024;                       // 256KB分块
  } else if (fileSize < 500 * 1024 * 1024) { // 100MB到500MB
    return 512 * 1024;                       // 512KB分块
  } else {
    return 1024 * 1024;                      // 1MB分块
  }
};
```

这个策略的考量是：小文件使用较小的分块获得更细粒度的恢复能力；中等文件使用平衡的分块大小；大文件使用较大的分块减少分块数量和管理开销。

#### 3.3.3 校验计算实现

校验计算的核心是使用Web Crypto API，它在现代浏览器中有硬件加速支持。

```typescript
class ChecksumVerifier {
  // 使用Web Crypto API计算校验和
  async computeChecksum(
    data: ArrayBuffer,
    algorithm: 'CRC32' | 'MD5' | 'SHA-256' = 'MD5'
  ): Promise<string> {
    if (algorithm === 'CRC32') {
      return this.computeCRC32(data);
    }
    
    // Web Crypto API支持的算法
    const algoMap: Record<string, string> = {
      'MD5': 'MD5',
      'SHA-256': 'SHA-256'
    };
    
    const hashBuffer = await crypto.subtle.digest(
      algoMap[algorithm],
      data
    );
    
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
  
  // CRC32实现（纯JavaScript）
  private computeCRC32(data: ArrayBuffer): string {
    let crc = 0xFFFFFFFF;
    const view = new Uint8Array(data);
    
    for (let i = 0; i < view.length; i++) {
      crc ^= view[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
      }
    }
    
    return (crc ^ 0xFFFFFFFF).toString(16).padStart(8, '0');
  }
  
  // 验证校验和
  async verifyChecksum(
    data: ArrayBuffer,
    expectedChecksum: string,
    algorithm: 'CRC32' | 'MD5' | 'SHA-256' = 'MD5'
  ): Promise<boolean> {
    const actualChecksum = await this.computeChecksum(data, algorithm);
    return actualChecksum.toLowerCase() === expectedChecksum.toLowerCase();
  }
}
```

为了不阻塞数据传输，校验计算应该在后台异步执行。我们实现一个验证队列，控制并行验证的数量：

```typescript
class AsyncChecksumVerifier {
  private verifier = new ChecksumVerifier();
  private queue: Array<() => Promise<void>> = [];
  private processing = 0;
  private readonly maxConcurrency = 4;  // 最大并行验证数
  
  // 异步验证，不阻塞调用者
  async verifyChunkAsync(
    chunkIndex: number,
    data: ArrayBuffer,
    expectedChecksum: string
  ): Promise<VerificationResult> {
    return new Promise((resolve) => {
      this.queue.push(async () => {
        const isValid = await this.verifier.verifyChecksum(
          data,
          expectedChecksum,
          'MD5'
        );
        
        resolve({
          chunkIndex,
          valid: isValid,
          timestamp: Date.now()
        });
      });
      
      this.processQueue();
    });
  }
  
  private async processQueue(): Promise<void> {
    if (this.processing >= this.maxConcurrency || this.queue.length === 0) {
      return;
    }
    
    this.processing++;
    const task = this.queue.shift();
    
    if (task) {
      await task();
    }
    
    this.processing--;
    this.processQueue();
  }
}
```

## 四、实施步骤

### 4.1 阶段一：基础设施准备

#### 4.1.1 新增依赖

断点续传功能需要IndexedDB封装库来简化操作：

```json
{
  "dependencies": {
    "idb": "^8.0.0"
  }
}
```

idb是一个轻量级的IndexedDB Promise封装库，提供了简洁的API来创建数据库、对象存储和执行事务。相比直接使用原生IndexedDB API，idb的代码更加清晰易读。

#### 4.1.2 新增文件结构

需要创建的文件组织如下：

```
packages/client/src/
├── hooks/
│   └── useP2PTransfer.ts              # 现有hook（增强）
├── utils/
│   └── p2p/
│       ├── CheckpointManager.ts       # 断点续传管理器（新增）
│       ├── ChecksumVerifier.ts        # 校验验证器（新增）
│       ├── TurnConfigProvider.ts      # TURN配置提供者（新增）
│       └── types.ts                   # 类型定义（新增）
└── components/
    └── transfer/
        ├── TransferProgress.tsx       # 现有组件（增强）
        └── ChecksumIndicator.tsx      # 校验状态指示器（新增）

packages/server/src/
├── socket/
│   └── handlers/
│       └── p2pHandler.ts              # 现有handler（增强）
└── api/
    └── turnConfig.ts                  # TURN配置API（新增）
```

### 4.2 阶段二：断点续传实现

#### 4.2.1 CheckpointManager实现

CheckpointManager是断点续传的存储层核心：

```typescript
// packages/client/src/utils/p2p/CheckpointManager.ts

import { openDB, DBSchema, IDBPDatabase } from 'idb';

interface P2PCheckpointDB extends DBSchema {
  checkpoints: {
    key: string;
    value: TransferCheckpoint;
    indexes: { 'by-transfer': string };
  };
  checksums: {
    key: string;
    value: ChecksumStorage;
    indexes: { 'by-transfer': string };
  };
}

class CheckpointManager {
  private db: IDBPDatabase<P2PCheckpointDB> | null = null;
  
  async initialize(): Promise<void> {
    if (this.db) return;
    
    this.db = await openDB<P2PCheckpointDB>('p2p-checkpoints', 1, {
      upgrade(db) {
        const checkpointStore = db.createObjectStore('checkpoints', {
          keyPath: 'transferId'
        });
        checkpointStore.createIndex('by-transfer', 'transferId');
        
        const checksumStore = db.createObjectStore('checksums', {
          keyPath: 'id'
        });
        checksumStore.createIndex('by-transfer', 'transferId');
      }
    });
  }
  
  async saveCheckpoint(checkpoint: TransferCheckpoint): Promise<void> {
    await this.initialize();
    
    const tx = this.db!.transaction('checkpoints', 'readwrite');
    await tx.store.put(checkpoint);
    await tx.done;
    
    // 异步存储校验和
    this.storeChecksumsAsync(checkpoint);
  }
  
  async loadCheckpoint(transferId: string): Promise<TransferCheckpoint | null> {
    await this.initialize();
    return await this.db!.get('checkpoints', transferId) || null;
  }
  
  async deleteCheckpoint(transferId: string): Promise<void> {
    await this.initialize();
    
    const tx = this.db!.transaction(['checkpoints', 'checksums'], 'readwrite');
    
    await tx.objectStore('checkpoints').delete(transferId);
    
    // 删除关联的校验和
    const checksums = await tx.objectStore('checksums')
      .index('by-transfer')
      .getAll(transferId);
    
    for (const checksum of checksums) {
      await tx.objectStore('checksums').delete(checksum.id);
    }
    
    await tx.done;
  }
  
  async getPendingTransfers(): Promise<TransferCheckpoint[]> {
    await this.initialize();
    return await this.db!.getAll('checkpoints');
  }
  
  private async storeChecksumsAsync(checkpoint: TransferCheckpoint): Promise<void> {
    if (!this.db) await this.initialize();
    
    const checksums = Object.entries(checkpoint.checksums).map(([index, data]) => ({
      id: `${checkpoint.transferId}-${index}`,
      transferId: checkpoint.transferId,
      chunkIndex: parseInt(index),
      checksum: data.checksum,
      verified: data.verified,
      createdAt: Date.now()
    }));
    
    if (checksums.length === 0) return;
    
    const tx = this.db!.transaction('checksums', 'readwrite');
    
    for (const checksum of checksums) {
      await tx.store.put(checksum);
    }
    
    await tx.done;
  }
}

export const checkpointManager = new CheckpointManager();
```

#### 4.2.2 useP2PTransfer增强

修改现有hook增加断点续传支持：

```typescript
// packages/client/src/hooks/useP2PTransfer.ts（修改）

import { useCallback, useEffect, useRef, useState } from 'react';
import { checkpointManager } from '@/utils/p2p/CheckpointManager';

interface TransferState {
  status: ResumeState;
  progress: number;
  transferredBytes: number;
  speed: number;
  error: string | null;
  checksumStatus: 'pending' | 'verified' | 'failed';
}

export function useP2PTransfer(options: {
  enableResume?: boolean;
  enableVerification?: boolean;
  chunkSize?: number;
} = {}) {
  const { enableResume = true, enableVerification = true } = options;
  
  const [state, setState] = useState<TransferState>({
    status: 'idle',
    progress: 0,
    transferredBytes: 0,
    speed: 0,
    error: null,
    checksumStatus: 'pending'
  });
  
  const transferRef = useRef<TransferController | null>(null);
  
  // 初始化时恢复未完成的传输
  useEffect(() => {
    if (enableResume) {
      resumePendingTransfers();
    }
  }, [enableResume]);
  
  const resumePendingTransfers = async () => {
    try {
      const pending = await checkpointManager.getPendingTransfers();
      
      for (const checkpoint of pending) {
        // 自动恢复最早的传输
        await resumeTransfer(checkpoint.transferId);
        break; // 一次只恢复一个
      }
    } catch (error) {
      console.error('恢复待传输失败:', error);
    }
  };
  
  const startTransfer = useCallback(async (
    file: File,
    peers: string[]
  ) => {
    const transferId = generateTransferId();
    
    const controller = new TransferController({
      file,
      transferId,
      peers,
      onProgress: (bytes) => {
        setState(prev => ({
          ...prev,
          progress: (bytes / file.size) * 100,
          transferredBytes: bytes
        }));
      },
      onComplete: () => {
        setState(prev => ({ ...prev, status: 'completed' }));
      },
      onError: (error) => {
        setState(prev => ({
          ...prev,
          status: 'error',
          error: error.message
        }));
      }
    });
    
    transferRef.current = controller;
    await controller.start();
    
    setState(prev => ({ ...prev, status: 'transferring' }));
  }, []);
  
  const pauseTransfer = useCallback(async () => {
    if (transferRef.current) {
      await transferRef.current.pause();
      setState(prev => ({ ...prev, status: 'paused' }));
    }
  }, []);
  
  const resumeTransfer = useCallback(async (transferId: string) => {
    const checkpoint = await checkpointManager.loadCheckpoint(transferId);
    
    if (checkpoint) {
      const controller = new TransferController({
        ...checkpoint,
        onProgress: (bytes) => {
          setState(prev => ({
            ...prev,
            progress: (bytes / checkpoint.fileInfo.size) * 100,
            transferredBytes: bytes
          }));
        },
        onComplete: () => {
          setState(prev => ({ ...prev, status: 'completed' }));
          checkpointManager.deleteCheckpoint(transferId);
        }
      });
      
      transferRef.current = controller;
      await controller.resume();
      setState(prev => ({ ...prev, status: 'transferring' }));
    }
  }, []);
  
  return {
    ...state,
    startTransfer,
    pauseTransfer,
    resumeTransfer
  };
}
```

### 4.3 阶段三：TURN服务器支持

#### 4.3.1 TurnConfigProvider实现

```typescript
// packages/client/src/utils/p2p/TurnConfigProvider.ts

interface TurnServer {
  url: string;
  username?: string;
  credential?: string;
  transport?: 'udp' | 'tcp';
}

class TurnConfigProvider {
  private configCache: {
    servers: TurnServer[];
    expiresAt: number;
  } | null = null;
  
  async getTurnConfig(): Promise<TurnServer[]> {
    // 检查缓存
    if (this.configCache && this.configCache.expiresAt > Date.now()) {
      return this.configCache.servers;
    }
    
    try {
      // 从服务器获取配置
      const response = await fetch('/api/turn-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: getCurrentUserId() })
      });
      
      if (response.ok) {
        const data = await response.json();
        
        this.configCache = {
          servers: data.iceServers,
          expiresAt: new Date(data.expiresAt).getTime()
        };
        
        return data.iceServers;
      }
    } catch (error) {
      console.warn('获取TURN配置失败，使用后备配置');
    }
    
    return this.getFallbackConfig();
  }
  
  private getFallbackConfig(): TurnServer[] {
    return [
      { url: 'stun:stun.l.google.com:19302' },
      { url: 'stun:stun1.l.google.com:19302' }
    ];
  }
  
  async getOptimalConfig(): Promise<RTCConfiguration> {
    const servers = await this.getTurnConfig();
    
    return {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        ...servers
      ],
      iceCandidatePoolSize: 10,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require'
    };
  }
}

export const turnConfigProvider = new TurnConfigProvider();
```

#### 4.3.2 后端TURN配置API

```typescript
// packages/server/src/api/turnConfig.ts

import { Router, Request, Response } from 'express';
import crypto from 'crypto';

const router = Router();
const TURN_SECRET = process.env.TURN_SECRET!;
const TURN_SERVER_URL = process.env.TURN_SERVER_URL!;

// 获取TURN配置
router.post('/turn-credentials', (req: Request, res: Response) => {
  const { userId } = req.body;
  
  if (!userId) {
    return res.status(400).json({ error: '缺少用户ID' });
  }
  
  // 生成四小时有效的临时凭证
  const ttl = 14400;
  const timestamp = Math.floor(Date.now() / 1000) + ttl;
  const username = `${timestamp}:${userId}`;
  
  // HMAC-SHA1签名
  const hmac = crypto.createHmac('sha1', TURN_SECRET);
  hmac.update(username);
  const credential = hmac.digest('base64');
  
  res.json({
    iceServers: [
      {
        urls: `${TURN_SERVER_URL}:3478`,
        username: username,
        credential: credential
      },
      {
        urls: `${TURN_SERVER_URL}:3478?transport=tcp`,
        username: username,
        credential: credential
      }
    ],
    expiresAt: new Date(timestamp * 1000).toISOString()
  });
});

export default router;
```

### 4.4 阶段四：分块MD5校验实现

```typescript
// packages/client/src/utils/p2p/ChecksumVerifier.ts

class ChecksumVerifier {
  async computeChecksum(
    data: ArrayBuffer,
    algorithm: 'CRC32' | 'MD5' | 'SHA-256' = 'MD5'
  ): Promise<string> {
    if (algorithm === 'CRC32') {
      return this.computeCRC32(data);
    }
    
    const algoMap: Record<string, string> = {
      'MD5': 'MD5',
      'SHA-256': 'SHA-256'
    };
    
    const hashBuffer = await crypto.subtle.digest(algoMap[algorithm], data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
  
  private computeCRC32(data: ArrayBuffer): string {
    let crc = 0xFFFFFFFF;
    const view = new Uint8Array(data);
    
    for (let i = 0; i < view.length; i++) {
      crc ^= view[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
      }
    }
    
    return (crc ^ 0xFFFFFFFF).toString(16).padStart(8, '0');
  }
  
  async verifyChecksum(
    data: ArrayBuffer,
    expectedChecksum: string,
    algorithm: 'CRC32' | 'MD5' | 'SHA-256' = 'MD5'
  ): Promise<boolean> {
    const actualChecksum = await this.computeChecksum(data, algorithm);
    return actualChecksum.toLowerCase() === expectedChecksum.toLowerCase();
  }
}

export const checksumVerifier = new ChecksumVerifier();
```

### 4.5 阶段五：UI增强

```typescript
// packages/client/src/components/transfer/ChecksumIndicator.tsx

import React from 'react';

interface ChecksumIndicatorProps {
  status: 'pending' | 'verified' | 'failed';
  verifiedChunks: number;
  totalChunks: number;
}

export const ChecksumIndicator: React.FC<ChecksumIndicatorProps> = ({
  status,
  verifiedChunks,
  totalChunks
}) => {
  const getStatusColor = () => {
    switch (status) {
      case 'verified': return 'text-green-500';
      case 'failed': return 'text-red-500';
      default: return 'text-yellow-500';
    }
  };
  
  return (
    <div className={`checksum-indicator ${getStatusColor()}`}>
      <span className="text-sm">
        校验: {verifiedChunks}/{totalChunks}
        {status === 'verified' && ' ✓'}
        {status === 'failed' && ' ✗'}
      </span>
    </div>
  );
};
```

## 五、测试策略

### 5.1 单元测试

单元测试覆盖各个独立模块的核心逻辑。

CheckpointManager测试：

```typescript
// packages/client/src/utils/p2p/__tests__/CheckpointManager.test.ts

import { checkpointManager } from '../CheckpointManager';

describe('CheckpointManager', () => {
  beforeEach(async () => {
    await checkpointManager.initialize();
  });
  
  afterEach(async () => {
    const pending = await checkpointManager.getPendingTransfers();
    for (const checkpoint of pending) {
      await checkpointManager.deleteCheckpoint(checkpoint.transferId);
    }
  });
  
  it('应该正确保存和加载检查点', async () => {
    const checkpoint: TransferCheckpoint = {
      transferId: 'test-1',
      fileInfo: { name: 'test.mp4', size: 1024, mimeType: 'video/mp4' },
      chunkInfo: { size: 256, count: 4, checksumAlgorithm: 'MD5' },
      progress: {
        completedChunks: [0, 1],
        totalReceived: 512,
        lastChunkIndex: 1,
        startedAt: Date.now(),
        updatedAt: Date.now()
      },
      connection: { peerId: 'peer-1', roomId: 'room-1', transferDirection: 'receive' },
      checksums: {}
    };
    
    await checkpointManager.saveCheckpoint(checkpoint);
    
    const loaded = await checkpointManager.loadCheckpoint('test-1');
    expect(loaded).not.toBeNull();
    expect(loaded?.fileInfo.name).toBe('test.mp4');
    expect(loaded?.progress.completedChunks).toHaveLength(2);
  });
});
```

ChecksumVerifier测试：

```typescript
// packages/client/src/utils/p2p/__tests__/ChecksumVerifier.test.ts

import { checksumVerifier } from '../ChecksumVerifier';

describe('ChecksumVerifier', () => {
  it('应该正确计算MD5校验和', async () => {
    const data = new TextEncoder().encode('hello world');
    const checksum = await checksumVerifier.computeChecksum(data.buffer, 'MD5');
    expect(checksum).toBe('5eb63bbbe01eeed093cb22bb8f5acdc3');
  });
  
  it('应该正确验证有效校验和', async () => {
    const data = new TextEncoder().encode('test data');
    const checksum = await checksumVerifier.computeChecksum(data.buffer, 'MD5');
    const isValid = await checksumVerifier.verifyChecksum(data.buffer, checksum, 'MD5');
    expect(isValid).toBe(true);
  });
  
  it('应该正确检测无效校验和', async () => {
    const data = new TextEncoder().encode('test data');
    const isValid = await checksumVerifier.verifyChecksum(data.buffer, 'invalid', 'MD5');
    expect(isValid).toBe(false);
  });
});
```

### 5.2 集成测试

集成测试验证多个组件的协作：

```typescript
// packages/client/src/hooks/__tests__/useP2PTransfer.resume.test.ts

import { renderHook, waitFor } from '@testing-library/react';
import { useP2PTransfer } from '../useP2PTransfer';

describe('useP2PTransfer - 断点续传', () => {
  it('应该在初始化时恢复未完成的传输', async () => {
    const mockCheckpoint = {
      transferId: 'test-resume',
      fileInfo: { name: 'test.mp4', size: 1024, mimeType: 'video/mp4' },
      progress: { completedChunks: [0], totalReceived: 256 }
    };
    
    jest.spyOn(checkpointManager, 'getPendingTransfers').mockResolvedValue([mockCheckpoint]);
    
    const { result } = renderHook(() => useP2PTransfer({ enableResume: true }));
    
    await waitFor(() => {
      expect(checkpointManager.getPendingTransfers).toHaveBeenCalled();
    });
  });
});
```

## 六、性能优化

### 6.1 校验计算优化

校验计算可能成为大文件传输的性能瓶颈。以下策略可以最小化其影响。

使用Web Crypto API进行硬件加速：

```typescript
async function computeChecksumWithHardwareAccelerate(
  data: ArrayBuffer,
  algorithm: string
): Promise<string> {
  const hashBuffer = await crypto.subtle.digest(algorithm, data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}
```

异步验证不阻塞传输：

```typescript
class AsyncVerificationQueue {
  private queue: Array<() => Promise<void>> = [];
  private processing = 0;
  private readonly maxConcurrency = 4;
  
  async add(verification: () => Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push(async () => {
        await verification();
        resolve();
      });
      
      if (this.processing < this.maxConcurrency) {
        this.processQueue();
      }
    });
  }
  
  private async processQueue(): Promise<void> {
    if (this.queue.length === 0) return;
    
    this.processing++;
    const task = this.queue.shift();
    
    if (task) await task();
    
    this.processing--;
    this.processQueue();
  }
}
```

### 6.2 存储优化

检查点存储采用增量更新策略，只保存变化的数据：

```typescript
class IncrementalCheckpointManager {
  private dirtyChunks: Set<number> = new Set();
  
  addVerifiedChunk(index: number, checksum: string): void {
    this.checksums.set(index, checksum);
    this.dirtyChunks.add(index);
  }
  
  async persist(): Promise<void> {
    if (this.dirtyChunks.size === 0) return;
    
    const dirtyData = {};
    for (const index of this.dirtyChunks) {
      dirtyData[index] = this.checksums.get(index);
    }
    
    await this.appendToStorage(dirtyData);
    this.dirtyChunks.clear();
  }
}
```

## 七、风险评估与应对

### 7.1 技术风险

IndexedDB在某些极端情况下可能不可用（如隐私模式下）。应对策略是降级到localStorage，并限制存储的检查点数量和大小。

校验计算可能在大文件传输时占用较多CPU。应对策略是使用异步队列控制并行度，在移动设备上降低并发数。

TURN服务器可能成为性能瓶颈。应对策略是优先使用直接连接，只在必要时才使用中继。

### 7.2 安全风险

TURN凭证泄露可能导致服务器被滥用。应对策略是使用临时凭证，限制凭证有效期，监控异常使用模式。

检查点数据包含文件路径等敏感信息。应对策略是对存储的数据进行加密，清理不再需要的检查点。

### 7.3 兼容性风险

老旧浏览器可能不支持Web Crypto API。应对策略是检测特性可用性，不支持时降级到纯JavaScript实现。

浏览器对IndexedDB的存储限制不一致。应对策略是检测可用空间，处理配额超出异常。

## 八、总结与建议

### 8.1 推荐实施顺序

建议按以下优先级顺序实施三个功能：

第一优先级是断点续传核心功能。这是用户感知最明显的改进，能够显著提升大文件传输的可靠性。

第二优先级是分块MD5校验。校验功能与断点续传配合使用，确保恢复传输的数据完整性。

第三优先级是TURN服务器支持。这个功能主要影响NAT穿透失败率较低的用户群体，但在特殊网络环境下至关重要。

### 8.2 关键成功指标

| 指标 | 目标值 | 测量方法 |
|------|--------|----------|
| 断点续传恢复成功率 | 大于95% | 统计恢复操作成功次数/总恢复尝试次数 |
| 校验失败检出率 | 100% | 人工构造错误数据，验证校验功能检出 |
| TURN连接成功率 | 大于99% | 在各种NAT类型环境下测试连接建立 |
| 校验计算开销占比 | 小于5% | 校验时间/总传输时间 |
| 检查点存储大小 | 小于100KB/传输 | 监控单个检查点的存储量 |

### 8.3 后续扩展方向

完成基础功能后，可以考虑以下扩展：

支持多文件传输队列管理，允许用户排队多个文件进行传输。

实现传输压缩，使用LZ4或Zstandard算法减少网络传输量。

添加带宽自适应功能，根据网络状况动态调整传输速率。

实现传输历史记录功能，允许用户查看和管理历史传输记录。

以上是P2P传输增强功能的完整实施计划。计划涵盖了技术方案、实现细节、测试策略和风险评估，可以作为后续开发的具体指导。
