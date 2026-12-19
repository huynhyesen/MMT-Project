#!/usr/bin/env bash

base_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)" || exit 1
exec /bin/bash "$base_dir/Chay_MayCon.sh" --unblock-all
