// Kết nối toast native với giao diện dùng chung của Mobile.
import type { ReactElement } from 'react';
import { toast } from 'sonner-native';

export { toast };

// Sonner Native nhận phần tử trực tiếp, giữ ID để caller có thể đóng đúng thông báo.
export function showCustomToast(
    content: ReactElement,
    id: string,
    duration: number,
) {
    return toast.custom(content, { id, duration });
}
