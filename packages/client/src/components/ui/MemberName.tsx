/** Keep the server's room number outside the nickname's text direction. */
export function MemberName({ name, alias }: { name: string; alias: string }) {
  return (
    <span>
      <bdi>{name}</bdi>{' '}
      <bdi
        dir="ltr"
        title={'本场编号 ' + alias}
        className="text-muted text-xs font-medium whitespace-nowrap"
      >
        · {alias}
      </bdi>
    </span>
  )
}
