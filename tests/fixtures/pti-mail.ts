// Fake PTI notices that follow the structure of the real ones. No real names, codes or numbers (decision 0007).
export const CLAIM_NO = '0000001/CN.4.5/BT-092/000/2026'

export const receivedSubject = `ABC - Thông báo nhận HSBT/ NOTIFICATION OF RECEIVING CLAIM DOCUMENT - NGUYEN VAN A - 10000001 - 0000000000 - ${CLAIM_NO}`
export const settlementSubject = `ABC - Thông báo trả tiền bảo hiểm/ NOTICE OF CLAIM SETTLEMENT - NGUYEN VAN A - 10000001 - 0000000000 - ${CLAIM_NO}`

const row = (label: string, english: string, value: string) =>
  `<tr><td><p>${label}<i>/${english}</i></p></td><td><p><b>${value}</b></p></td></tr>`

export function receivedHtml({ incident = '02/11/2026', claimNo = CLAIM_NO } = {}): string {
  return `<html><head><style>td{color:red}</style></head><body>
<p>Trung tâm PTI Care xin trân trọng thông báo đã nhận được Hồ sơ yêu cầu trả tiền bảo hiểm của Quý Khách hàng ngày 04/11/2026 như sau:</p>
<p><i>PTI Care Center would like to inform you that we have received your claim document on 04/11/2026 with details as follows:</i></p>
<table>${row('Số hồ sơ bồi thường', 'ID Claim:', claimNo)}${row('Tên bên mua bảo hiểm', 'Policy Holder', 'Cong ty ABC')}${row('Tên người được bảo hiểm', 'Insured', 'NGUYEN VAN A - 10000001')}${row('Tên nhân viên', 'Employee', '')}${row('Ngày xảy ra sự kiện bảo hiểm', 'Date of incident', incident)}</table>
</body></html>`
}

export function settlementHtml({ claimed = '500,000', paid = '500,000', claimNo = CLAIM_NO } = {}): string {
  return `<html><body><p>Ngày thông báo/<i>Date</i>: 08/11/2026</p>
<table>${row('Số hồ sơ bồi thường', 'ID Claim:', claimNo)}${row('Tên bên mua bảo hiểm', 'Policy Holder', 'Cong ty ABC')}${row('Tên người được bảo hiểm', 'Insured', 'NGUYEN VAN A - 10000001')}${row('Tên nhân viên', 'Employee', '')}${row('Số tiền yêu cầu trả tiền bảo hiểm', 'Claimed Amount:', `${claimed} VND`)}${row('Số tiền được chi trả bảo hiểm', 'Paid Amount:', `${paid} VND`)}</table>
<ul><li>Chủ tài khoản/<i>Beneficiary</i>: NGUYEN VAN A</li><li>Số tài khoản/<i>Account no</i>: 9990001112223</li></ul>
<a href="https://tracking.example.invalid/x">Tại đây</a></body></html>`
}
