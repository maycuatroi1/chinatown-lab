# chinatown-lab

Phòng thí nghiệm TypeScript cho board game Chinatown: engine luật chạy theo seed, mô-đun định giá thương vụ, bot tự
chơi và tiến hoá chính sách, visualizer để xem replay và chơi với bot có huấn luyện viên chấm offer, bài tập tính nhanh.

Harness, spec luật và chứng minh công thức: `../chinatown-harness`. Plan `tu-choi-va-luyen-tap` trên hub (dự án
`chinatown`) dựng phần còn lại.

## Dựng

Cần Node 22 (từ 22.12; `.nvmrc` ghi `22`) và npm. Clone chinatown-harness cạnh repo này, rồi:

```sh
git clone https://github.com/maycuatroi1/chinatown-harness.git ../chinatown-harness   # nếu chưa có
npm ci
npm run sync-rules
npm run typecheck
npm test
```

| Lệnh | Làm gì |
|---|---|
| `npm ci` | Cài đúng phiên bản ghi trong `package-lock.json` |
| `npm run sync-rules` | Chép `spec/rules.json` và `spec/golden-cases.json` của harness vào `rules/` trùng byte, rồi nạp thử bằng bộ kiểm của lab. Không thấy harness thì báo lỗi, exit 1 và không đụng `rules/` |
| `npm run sync-rules -- --check` | Chỉ so, không ghi; exit 1 khi `rules/` khác harness |
| `npm run typecheck` | `tsc` chế độ strict, không sinh file |
| `npm test` | Vitest chạy `tests/**/*.test.ts` |

`sync-rules` tìm harness theo thứ tự: `--harness <thư mục>`, biến môi trường `CHINATOWN_HARNESS`, rồi
`../chinatown-harness`.

## Luật trong code

`rules/` là bản sao đã commit của `spec/` trong harness. Không sửa tay: đổi luật trong harness theo `spec/README.md`
ở đó, rồi `npm run sync-rules` ở đây. CI (GitHub Actions, mỗi pull request) không có harness bên cạnh nên chạy
typecheck và test trên bản sao đã commit; `python3 scripts/verify_seams.py` trong harness kiểm hai bản sao trùng byte
với `spec/`.

Code đọc luật qua `src/rules/`, không chép hằng số luật vào code:

- `RULES` trong `src/rules/index.ts`: luật kiểu `Rules`, kiểm khi nạp và đóng băng sâu.
- `GOLDEN_CASES` trong `src/rules/golden.ts`: ca chuẩn cho test của mô-đun định giá.
- `src/rules/schema.ts`: bộ kiểm. Nhận đúng dạng `spec_version` 1, từ chối khoá lạ, kiểm cấu trúc (Bảng 1 đủ mọi số
  người và mọi năm, Bảng 2 đủ mọi cỡ tiệm, lô đánh số liền từ 1) và báo mọi chỗ sai kèm đường dẫn trong file.

## Cấu trúc

```
rules/        bản sao spec của harness (không sửa tay)
src/rules/    kiểu Rules, bộ kiểm khi nạp, RULES và GOLDEN_CASES
src/tools/    công cụ chạy trên Node (sync-rules)
scripts/      điểm vào của các lệnh npm
tests/        test Vitest
```
