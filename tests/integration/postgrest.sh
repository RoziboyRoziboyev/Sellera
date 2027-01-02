#!/usr/bin/env bash
# PostgREST (MIT): Supabase ishlatadigan REST qatlami. Versiya va xesh qotirilgan.
set -euo pipefail
version=v13.0.7
sha=4153f81ccc40e7b735edc89cd84b49da25ba27eb37d57c7f6a82c9005a0b762b
mkdir -p .integration
curl -sSfL -o .integration/postgrest.tar.xz \
  "https://github.com/PostgREST/postgrest/releases/download/${version}/postgrest-${version}-linux-static-x86-64.tar.xz"
echo "${sha}  .integration/postgrest.tar.xz" | sha256sum -c -
tar -xJf .integration/postgrest.tar.xz -C .integration postgrest
