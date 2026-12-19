export function historyPath(params: URLSearchParams) {
  const query = new URLSearchParams()
  for (const field of [
    'from',
    'to',
    'sessionId',
    'query',
    'problem',
    'offset',
    'selected',
    'eventOffset',
    'taskOffset',
  ]) {
    const value = params.get(field)
    if (value) query.set(field, value)
  }
  if (!query.has('selected')) query.set('summaryOnly', '1')
  for (const field of ['from', 'to']) {
    const date = query.get(field)
    if (!date) continue
    const local = new Date(date + 'T00:00:00')
    if (field === 'to') local.setDate(local.getDate() + 1)
    query.set(field, String(local.getTime()))
  }
  return 'history?' + query
}

export function selectSession(params: URLSearchParams, id: string) {
  const next = new URLSearchParams(params)
  next.delete('eventOffset')
  next.delete('taskOffset')
  if (id) next.set('selected', id)
  else next.delete('selected')
  return next
}
