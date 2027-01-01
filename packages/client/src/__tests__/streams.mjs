import { CompressionStream, DecompressionStream } from 'node:stream/web'

// Match Node's Response in jsdom VMs without adding Node globals to the app's types.
globalThis.CompressionStream ??= CompressionStream
globalThis.DecompressionStream ??= DecompressionStream
