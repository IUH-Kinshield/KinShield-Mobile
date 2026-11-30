// Kết nối toast web với giao diện dùng chung của Mobile.
import type { ReactElement } from 'react';
import { toast } from 'sonner';

export { toast };

// Sonner Web nhận hàm render. Giao diện truyền vào tự định dạng toàn bộ thông báo.
export function showCustomToast(
    content: ReactElement,
    id: string,
    duration: number,
) {
    return toast.custom(() => content, { id, duration, unstyled: true });
}
