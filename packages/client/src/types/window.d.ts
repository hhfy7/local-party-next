/**
 * File System Access API 类型定义
 * 参考: https://developer.mozilla.org/en-US/docs/Web/API/window/showOpenFilePicker
 */

export {}

declare global {
  interface Window {
    showSaveFilePicker?(options: {
      suggestedName: string
    }): Promise<FileSystemFileHandle>
    showOpenFilePicker(
      options?: FilePickerOptions,
    ): Promise<FileSystemFileHandle[]>
  }

  interface FilePickerOptions {
    multiple?: boolean
    types?: FilePickerAcceptType[]
    excludeAcceptAllOption?: boolean
  }

  interface FilePickerAcceptType {
    description?: string
    accept: Record<string, string | string[]>
  }

  interface FileSystemFileHandle {
    queryPermission(options?: {
      mode: 'read' | 'readwrite'
    }): Promise<PermissionState>
    requestPermission(options?: {
      mode: 'read' | 'readwrite'
    }): Promise<PermissionState>
  }
}
