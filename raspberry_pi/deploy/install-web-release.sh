#!/usr/bin/env bash
set -euo pipefail

archive=${1:?Uso: sudo bash deploy/install-web-release.sh caminho/do/pacote.tar.gz}
root=/opt/smart-entry
web=$root/apps/web
service=smart-locker-web.service

[[ "$(id -u)" == 0 && -f "$root/pnpm-lock.yaml" && -d "$web/node_modules/next" ]]
exec 9>"$web/.release.lock"
flock -n 9

staging=$(mktemp -d "$web/.release.XXXXXXXX")
paths=(.next next.config.ts public)
switching=0

cleanup() {
    local result=$?
    trap - EXIT
    if (( switching && result )); then
        systemctl stop "$service" || true
        for path in "${paths[@]}"; do
            if [[ ! -e "$staging/incoming/$path" && -e "$web/$path" ]]; then
                mv -- "$web/$path" "$staging/rejected/$path"
            fi
            if [[ -e "$staging/previous/$path" ]]; then
                mv -- "$staging/previous/$path" "$web/$path"
            fi
        done
        systemctl start "$service" || true
    fi
    rm -rf -- "$staging"
    exit "$result"
}
trap cleanup EXIT

mkdir -- "$staging/incoming" "$staging/previous" "$staging/rejected"
tar --extract --gzip --file "$archive" --directory "$staging/incoming" --no-same-owner --no-same-permissions
incoming=$staging/incoming
[[ -s "$incoming/.next/BUILD_ID" && -d "$incoming/.next/server" && -d "$incoming/.next/static" ]]
[[ -f "$incoming/next.config.ts" && -d "$incoming/public" ]]

installed_lock=$(sed 's/\r$//' "$root/pnpm-lock.yaml" | sha256sum)
if [[ $(<"$incoming/pnpm-lock.sha256") != "${installed_lock%% *}" ]]; then
    echo "O pacote exige outra versão do pnpm-lock.yaml. Atualize o código e as dependências no Pi antes de instalar." >&2
    exit 1
fi

chmod -R a+rX,go-w -- "$incoming"
chown -R smart-entry:smart-entry -- "$incoming/.next"

systemctl stop "$service"
switching=1
for path in "${paths[@]}"; do
    if [[ -e "$web/$path" ]]; then
        mv -- "$web/$path" "$staging/previous/$path"
    fi
    mv -- "$incoming/$path" "$web/$path"
done
systemctl start "$service"

for attempt in {1..20}; do
    if curl --fail --silent --max-time 3 http://127.0.0.1:3000/login >/dev/null; then
        echo "Painel publicado. Build $(<"$web/.next/BUILD_ID")."
        exit 0
    fi
    sleep 1
done

echo "O painel não respondeu. Restaurando a versão anterior." >&2
exit 1
