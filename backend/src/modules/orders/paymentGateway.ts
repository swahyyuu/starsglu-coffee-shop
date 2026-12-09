import crypto from 'node:crypto';
import { formatUniqueCodePadded, type OrderDto, type QrisChargeDto } from '@starsglu/contracts';

export type QrisOrderInput = Pick<
  OrderDto,
  | 'id'
  | 'slip_code'
  | 'final_total_idr'
  | 'unique_payment_code_idr'
  | 'expires_at'
  | 'customer_name'
> & {
  total_payable_idr?: number;
};

/**
 * Gateway adapter boundary for QRIS dynamic/local charge creation.
 * V2 Midtrans/Xendit integrations implement this interface without changing
 * POS UI or immutable invoice schemas.
 */
export interface PaymentGatewayAdapter {
  readonly providerName: string;
  createQrisCharge(order: QrisOrderInput): Promise<QrisChargeDto>;
}

function formatTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export class LocalQrisGatewayAdapter implements PaymentGatewayAdapter {
  readonly providerName = 'STARSGLU_LOCAL_QRIS';

  async createQrisCharge(order: QrisOrderInput): Promise<QrisChargeDto> {
    const uniqueCodeIdr = order.unique_payment_code_idr ?? 0;
    const totalPayableIdr = order.total_payable_idr ?? order.final_total_idr;
    const providerRef = `SGL-QR-${order.slip_code}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const merchantInfo = formatTlv('00', 'ID.CO.STARSGLU.QRIS') + formatTlv('01', 'STARSGLU01');
    const additionalData =
      uniqueCodeIdr > 0
        ? formatTlv('01', order.slip_code) + formatTlv('05', formatUniqueCodePadded(uniqueCodeIdr))
        : formatTlv('01', order.slip_code);
    const bodyWithoutCrc =
      formatTlv('00', '01') +
      formatTlv('01', '12') +
      formatTlv('26', merchantInfo) +
      formatTlv('52', '5814') +
      formatTlv('53', '360') +
      formatTlv('54', String(totalPayableIdr)) +
      formatTlv('58', 'ID') +
      formatTlv('59', 'STARSGLU CAFE') +
      formatTlv('60', 'JAKARTA') +
      formatTlv('62', additionalData) +
      '6304';

    const qrPayload = `${bodyWithoutCrc}${crc16Ccitt(bodyWithoutCrc)}`;

    return {
      provider: this.providerName,
      qr_payload: qrPayload,
      expires_at: order.expires_at,
      provider_ref: providerRef,
      total_payable_idr: totalPayableIdr,
      unique_payment_code_idr: uniqueCodeIdr,
    };
  }
}

export const defaultPaymentGatewayAdapter: PaymentGatewayAdapter = new LocalQrisGatewayAdapter();
