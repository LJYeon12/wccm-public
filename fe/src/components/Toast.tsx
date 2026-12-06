// 짧은 알림(부품과 화면 나누기 3절, 디자인 시스템 "짧은 알림").
// 성공하고 같은 화면에서 일을 이어 갈 때 씁니다. status이고 3.5초 뒤 저절로 사라집니다(I-2, I-8).
// 한 번에 하나만 보이고, 새 알림이 오면 바꾸고 시간을 다시 셉니다. 나타나고 사라질 때 움직임은 없습니다(I-7).
import { createContext, use, useEffect, useState, type ReactNode } from 'react';

export const TOAST_MS = 3500;

interface ToastApi {
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

interface ToastItem {
  id: number;
  message: string;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);

  // setItem은 바뀌지 않으므로 처음 한 번 만든 값을 계속 넘깁니다. 알림이 바뀌어도 쓰는 쪽이 다시 그려지지 않습니다.
  const [api] = useState<ToastApi>(() => ({
    show: (message: string) => setItem((prev) => ({ id: (prev?.id ?? 0) + 1, message })),
  }));

  // 알림이 바뀔 때마다 시간을 새로 셉니다. 바깥 타이머와 맞추는 효과입니다(FR-SY-05).
  useEffect(() => {
    if (!item) return;
    const timer = setTimeout(() => setItem(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [item]);

  return (
    <ToastContext value={api}>
      {children}
      {/* status 영역은 늘 두고 안의 내용만 바꿉니다. 새로 붙은 영역의 첫 내용을 읽지 않는 화면 읽기 프로그램이 있습니다(검토 R6). */}
      <div className="toast-layer" role="status">
        {item && (
          <div key={item.id} className="toast">
            <span>{item.message}</span>
          </div>
        )}
      </div>
    </ToastContext>
  );
}

export function useToast(): ToastApi {
  const api = use(ToastContext);
  if (!api) throw new Error('useToast는 ToastProvider 안에서만 씁니다.');
  return api;
}
