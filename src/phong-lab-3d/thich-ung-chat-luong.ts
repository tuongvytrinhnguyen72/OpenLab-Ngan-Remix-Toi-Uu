/**
 * Chất lượng render tự điều chỉnh theo thiết bị (Tran 14:07 +07 ngày
 * 2026-12-04: app phải mượt 60 FPS cả trên điện thoại yếu).
 *
 * - `getDeviceQualityTier`: chọn mức trần ngay từ đầu theo thiết bị
 *   (điện thoại cảm ứng / ít CPU / ít RAM / màn nhỏ → mức thấp hơn).
 * - `createQualityGovernor`: trong lúc đang chạy hoạt hình/kéo thả, đo
 *   thời gian từng khung hình; khung hình chậm liên tục thì hạ độ phân
 *   giải render (pixelRatio) rồi tắt bóng đổ; nhanh trở lại thì tăng dần.
 *   Chỉ đo khi khung hình chạy liên tiếp (renderer on-demand nên lúc rảnh
 *   không có khung hình để đo — không tính khoảng rảnh vào FPS).
 */

export type QualityTier = 'low' | 'medium' | 'high';

export const MIN_TOUCH_TARGET_PX = 40;
export const PHONE_BREAKPOINT_PX = 768;
export const TABLET_BREAKPOINT_PX = 1200;

/** Độ phân giải render tối đa theo mức (nhân với devicePixelRatio). */
export const QUALITY_MAX_PIXEL_RATIO: Record<QualityTier, number> = {
  low: 1.25,
  medium: 1.5,
  high: 2,
};

/** Các nấc pixelRatio mà governor bước qua khi máy chậm (cao → thấp). */
export const PIXEL_RATIO_STEPS = [2, 1.5, 1.25, 1] as const;

export interface DeviceQualityInput {
  isSoftwareGl: boolean;
  isCoarsePointer: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  screenWidth: number;
}

export function getDeviceQualityTier(input: DeviceQualityInput): QualityTier {
  if (input.isSoftwareGl) return 'low';
  // Điện thoại màn nhỏ + cảm ứng: bắt đầu ở mức trung bình để giữ 60 FPS.
  if (input.isCoarsePointer && input.screenWidth < PHONE_BREAKPOINT_PX) {
    return 'medium';
  }
  // Máy yếu (ít CPU/RAM): mức thấp.
  if (
    (typeof input.hardwareConcurrency === 'number' && input.hardwareConcurrency <= 4) ||
    (typeof input.deviceMemory === 'number' && input.deviceMemory <= 4)
  ) {
    return 'low';
  }
  return 'high';
}

export interface QualityGovernor {
  /** Ghi nhận một khung hình (chỉ gọi khi khung hình chạy liên tiếp). */
  observeFrame: (frameMs: number, nowMs: number) => 'down' | 'up' | null;
  /** Nấc pixelRatio hiện tại (chỉ số trong PIXEL_RATIO_STEPS). */
  currentStep: () => number;
  /** pixelRatio hiện tại. */
  currentPixelRatio: () => number;
  /** Có nên tắt bóng đổ không (máy vẫn chậm ở nấc thấp nhất). */
  shadowsOff: () => boolean;
  /**
   * Governor đã phải hạ chất lượng so với nấc khởi đầu chưa (hạ pixelRatio
   * hoặc tắt bóng). Dùng để ngừng các hoạt hình trang trí ép vẽ liên tục
   * (kệ nguyên tử/DNA/hạt nơ-ron) khi máy đang đuối — máy khỏe không đổi.
   */
  isDegraded: () => boolean;
}

/** Khung hình chậm hơn 24 ms (~dưới 42 FPS) thì hạ chất lượng. */
export const GOVERNOR_SLOW_FRAME_MS = 24;
/** Khung hình nhanh hơn 14 ms (~trên 70 FPS) thì tăng chất lượng lại. */
export const GOVERNOR_FAST_FRAME_MS = 14;
/**
 * Cửa sổ đánh giá governor. Trước đây chờ đủ 2 giây + 20 khung hình mới
 * hạ nấc đầu tiên: trên điện thoại khung hình 100–300 ms thì phải 4–6
 * giây máy chạy quá tải mới được giảm tải, đủ lâu để trình duyệt ngắt
 * WebGL (lỗi "WebGL không phản hồi" khi xoay phòng trống). Nay đánh giá
 * sớm hơn: 750 ms / 8 khung hình, và khung hình rất chậm (> 50 ms, dưới
 * 20 FPS) thì chỉ cần 500 ms / 4 khung hình.
 */
export const GOVERNOR_WINDOW_MS = 750;
export const GOVERNOR_WINDOW_MIN_FRAMES = 8;
export const GOVERNOR_SEVERE_FRAME_MS = 50;
export const GOVERNOR_SEVERE_WINDOW_MS = 500;
export const GOVERNOR_SEVERE_MIN_FRAMES = 4;

export function createQualityGovernor(maxPixelRatio: number): QualityGovernor {
  let stepIndex = PIXEL_RATIO_STEPS.findIndex((r) => r <= maxPixelRatio);
  if (stepIndex < 0) stepIndex = PIXEL_RATIO_STEPS.length - 1;
  const initialStepIndex = stepIndex;
  let shadowsOff = false;
  let windowStartMs: number | null = null;
  let windowFrames = 0;
  let windowTotalMs = 0;
  // -Infinity: lần hạ nấc đầu tiên không bị cooldown chặn (nowMs là
  // performance.now() nên trong thực tế cũng vậy; viết tường minh để
  // đúng cả khi đồng hồ bắt đầu gần 0).
  let lastChangeMs = Number.NEGATIVE_INFINITY;
  let fastWindows = 0;

  const observeFrame = (frameMs: number, nowMs: number): 'down' | 'up' | null => {
    if (windowStartMs === null) {
      windowStartMs = nowMs;
      windowFrames = 0;
      windowTotalMs = 0;
    }
    windowFrames += 1;
    windowTotalMs += frameMs;
    const windowElapsedMs = nowMs - windowStartMs;
    const windowAvgMs = windowTotalMs / windowFrames;
    // Đánh giá sớm (xem GOVERNOR_WINDOW_MS): cửa sổ thường 750 ms / 8
    // khung hình; khung hình rất chậm thì 500 ms / 4 khung hình là đủ
    // kết luận máy đang quá tải, hạ tải ngay thay vì chờ đủ 2 giây.
    const windowReady =
      (windowElapsedMs >= GOVERNOR_WINDOW_MS &&
        windowFrames >= GOVERNOR_WINDOW_MIN_FRAMES) ||
      (windowElapsedMs >= GOVERNOR_SEVERE_WINDOW_MS &&
        windowFrames >= GOVERNOR_SEVERE_MIN_FRAMES &&
        windowAvgMs > GOVERNOR_SEVERE_FRAME_MS);
    if (!windowReady) return null;
    const avgMs = windowAvgMs;
    windowStartMs = null;
    windowFrames = 0;
    windowTotalMs = 0;
    // Chống dao động: hai lần đổi nấc cách nhau tối thiểu 2 giây, nhưng
    // khi khung hình rất chậm thì rút còn 800 ms để thoát quá tải nhanh.
    const cooldownMs = avgMs > GOVERNOR_SEVERE_FRAME_MS ? 800 : 2000;
    if (nowMs - lastChangeMs < cooldownMs) return null;
    if (avgMs > GOVERNOR_SLOW_FRAME_MS) {
      fastWindows = 0;
      if (stepIndex < PIXEL_RATIO_STEPS.length - 1) {
        stepIndex += 1;
        lastChangeMs = nowMs;
        return 'down';
      }
      if (!shadowsOff) {
        shadowsOff = true;
        lastChangeMs = nowMs;
        return 'down';
      }
      return null;
    }
    if (avgMs < GOVERNOR_FAST_FRAME_MS) {
      fastWindows += 1;
      // Cần 3 cửa sổ nhanh liên tiếp mới tăng lại (tránh dao động).
      if (fastWindows >= 3) {
        fastWindows = 0;
        if (shadowsOff) {
          shadowsOff = false;
          lastChangeMs = nowMs;
          return 'up';
        }
        if (stepIndex > 0) {
          stepIndex -= 1;
          lastChangeMs = nowMs;
          return 'up';
        }
      }
      return null;
    }
    fastWindows = 0;
    return null;
  };

  return {
    observeFrame,
    currentStep: () => stepIndex,
    currentPixelRatio: () => PIXEL_RATIO_STEPS[stepIndex],
    shadowsOff: () => shadowsOff,
    isDegraded: () => stepIndex > initialStepIndex || shadowsOff,
  };
}
