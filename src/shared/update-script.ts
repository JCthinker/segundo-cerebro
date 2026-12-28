/**
 * Guion que instala una versión ya descargada cuando la app se ha cerrado.
 * Se ejecuta con: sh -c <guion> install <app instalada> <app nueva> <versión de la nueva>
 *
 * Si se le da la versión de la nueva, primero pregunta a GitHub cuál es la última:
 * solo cambia la app si sigue siendo esa. Si es otra, o no se puede saber, no toca nada
 * (la próxima vez que abras la app bajará la buena).
 */
export function installerScript(opts: { pid: number; repo: string; relaunch: boolean }): string {
  return `
while kill -0 ${opts.pid} 2>/dev/null; do sleep 0.3; done
TARGET="$1"; NEW="$2"; EXPECTED="$3"
OK=1
if [ -n "$EXPECTED" ]; then
  LATEST=$(curl -fsSL -m 20 -H "Accept: application/vnd.github+json" -H "User-Agent: segundo-cerebro-updater" \\
    "https://api.github.com/repos/${opts.repo}/releases/latest" 2>/dev/null \\
    | grep -o '"tag_name": *"[^"]*"' | head -n 1 | sed -e 's/.*"v\\{0,1\\}\\([^"]*\\)"$/\\1/')
  [ "$LATEST" = "$EXPECTED" ] || OK=0
fi
if [ "$OK" = 1 ]; then
  rm -rf "$TARGET.old"
  if mv "$TARGET" "$TARGET.old" && mv "$NEW" "$TARGET"; then
    rm -rf "$TARGET.old"
    xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null
  else
    [ -d "$TARGET" ] || mv "$TARGET.old" "$TARGET"
  fi
fi
${opts.relaunch ? 'if [ -n "$CEREBRO_DATA_DIR" ]; then open -n --env CEREBRO_DATA_DIR="$CEREBRO_DATA_DIR" "$TARGET"; else open "$TARGET"; fi' : ''}
`
}
