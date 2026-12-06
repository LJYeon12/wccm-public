import type { Readable } from 'node:stream';

/** 객체 저장소 연결은 서버 설정에서 주입합니다. 시험에서는 같은 계약으로 대신합니다. */
export interface ObjectStorage {
  put(
    object: {
      key: string;
      path: string;
      size: number;
      contentType: string;
    },
    signal: AbortSignal,
  ): Promise<void>;
  remove(key: string, signal: AbortSignal): Promise<void>;
  /** 파일 전체를 받습니다. 공용 양식(20MB 이하)을 C9로 보낼 때 씁니다. */
  get(key: string, signal: AbortSignal): Promise<Buffer>;
}

export const objectStorageTimeout = () => AbortSignal.timeout(30_000);

/** 작성 문서는 서버 임시 파일 없이 올립니다. 어댑터는 스트림을 다 읽은 뒤에 성공해야 합니다. */
export interface DocumentStorage {
  put(object: { key: string; body: Readable }, signal: AbortSignal): Promise<void>;
  get(key: string, signal: AbortSignal): Promise<Readable>;
  remove(key: string, signal: AbortSignal): Promise<void>;
}

/** 새 객체의 사본을 DB 커밋 뒤 서버 디스크에 둡니다. */
export interface DocumentDiskCopy {
  put(key: string, body: Readable, signal: AbortSignal): Promise<void>;
}
