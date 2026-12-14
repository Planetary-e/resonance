#!/bin/sh
# Generate a short-lived private loopback CA and server certificate.
set -eu
umask 077
dir=$1
mkdir -p "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -sha256 -subj '/CN=Disposable Resonance QA CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -keyout "$dir/ca.key" -out "$dir/test-ca.crt" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=localhost' -keyout "$dir/localhost.key" -out "$dir/leaf.csr" 2>/dev/null
cat > "$dir/leaf.ext" <<'EXT'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,IP:127.0.0.1
EXT
openssl x509 -req -in "$dir/leaf.csr" -CA "$dir/test-ca.crt" -CAkey "$dir/ca.key" -CAcreateserial \
    -days 1 -sha256 -extfile "$dir/leaf.ext" -out "$dir/localhost.crt" 2>/dev/null
