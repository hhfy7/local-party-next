import { randomBytes } from 'node:crypto'

export const generateRecordId = () => randomBytes(10).toString('hex')

export const generateRoomId = (length = 5): string => {
  let result = ''
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const charactersLength = characters.length
  for (let i = 0; i < length; i++) {
    result += characters.charAt(Math.floor(Math.random() * charactersLength))
  }
  return result
}
