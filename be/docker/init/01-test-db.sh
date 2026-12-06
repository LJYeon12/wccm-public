#!/bin/sh
# 시험은 개발 DB와 따로 둔 wccm_test DB를 씁니다. 계정 이름은 환경 변수에서 받습니다.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname wccm_dev \
  -c "CREATE DATABASE wccm_test OWNER \"$POSTGRES_USER\";"
