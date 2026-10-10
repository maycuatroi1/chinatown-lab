# chinatown-lab

Code TypeScript của cụm `chinatown`: engine luật, mô-đun định giá, bot, self-play và tiến hoá chính sách, visualizer,
bài tập tính nhanh. Harness của cụm là `../chinatown-harness`; đọc `CLUSTER.md` ở đó trước khi đổi thứ gì đi qua ranh
giới repo.

- Dựng và kiểm (Node 22): `npm ci`, `npm run sync-rules` (cần `../chinatown-harness`), `npm run typecheck`,
  `npm test`. Giữ typecheck và test xanh trước mỗi commit; CI chạy hai lệnh đó trên pull request với bản sao đã
  commit trong `rules/`.
- Luật lấy từ `rules/rules.json` và ca chuẩn từ `rules/golden-cases.json`, là bản sao trùng byte của `spec/` trong
  harness. Không sửa hai file đó ở đây: đổi trong harness rồi `npm run sync-rules`. Không chép hằng số luật vào code;
  đọc `RULES` từ `src/rules/index.ts` (kiểm khi nạp) và `GOLDEN_CASES` từ `src/rules/golden.ts`.
- Repo này sở hữu định dạng replay (`schemas/replay.schema.json`). Đổi schema thì đổi ở đây trước, rồi chạy
  `python3 scripts/verify_seams.py` trong harness để kiểm replay đang lưu ở `research/`.
- Engine chạy theo seed: cùng seed và cùng bot cho cùng replay. Bot chỉ thấy thông tin người chơi thật thấy; tiền của
  người khác và thẻ đã bỏ là thông tin ẩn.
- Bot heuristic, huấn luyện viên và bài tập dùng chung một mô-đun định giá; công thức và chứng minh ở
  `../chinatown-harness/research/chien-thuat-thuong-luong.md` và `research/2026-10-07-cong-thuc-thuong-vu/`.
- Plan đang làm: `tu-choi-va-luyen-tap` trên hub, dự án `chinatown` (`evo harness show tu-choi-va-luyen-tap` từ
  harness). Ghi tiến độ bằng `evo harness step` từ harness, kèm `chinatown-lab@<sha>` trong evidence.
- Tên hàm, biến, comment viết tiếng Anh; giao diện và tài liệu viết tiếng Việt có dấu đầy đủ. Không dùng ký tự middle
  dot (U+00B7) làm dấu phân cách.
- Không push lên `main`, không merge, không đăng artifact khi người dùng chưa yêu cầu.
