# chinatown-lab

Code TypeScript của cụm `chinatown`: engine luật, mô-đun định giá, bot, self-play và tiến hoá chính sách, visualizer,
bài tập tính nhanh. Harness của cụm là `../chinatown-harness`; đọc `CLUSTER.md` ở đó trước khi đổi thứ gì đi qua ranh
giới repo.

- Dựng và kiểm (Node 22): `npm ci`, `npm run sync-rules` (cần `../chinatown-harness`), `npm run typecheck`,
  `npm test`. Giữ typecheck và test xanh trước mỗi commit. CI (`.github/workflows/ci.yml`, mỗi pull request) chạy
  hai lệnh đó với bản sao đã commit trong `rules/` ở job `check`, và `npm run test:ui`, `npm run test:artifact` ở job
  `ui`.
- Luật lấy từ `rules/rules.json` và ca chuẩn từ `rules/golden-cases.json`, là bản sao trùng byte của `spec/` trong
  harness. Không sửa hai file đó ở đây: đổi trong harness rồi `npm run sync-rules`. Không chép hằng số luật vào code;
  đọc `RULES` từ `src/rules/index.ts` (kiểm khi nạp) và `GOLDEN_CASES` từ `src/rules/golden.ts`.
- Repo này sở hữu định dạng replay (`schemas/replay.schema.json`). Nguồn là zod schema trong `src/replay/schema.ts`:
  đổi ở đó, chạy `npm run replay-schema` để sinh lại file JSON Schema, rồi chạy `python3 scripts/verify_seams.py`
  trong harness: nó kiểm file JSON Schema, `tests/fixtures/*.replay.json` và replay đang lưu ở `research/`. Đổi
  engine làm `tests/fixtures/4p-seed7.replay.json` không phát lại được nghĩa là replay cũ hỏng; chỉ ghi lại fixture
  khi chủ ý đổi định dạng hay luật.
- Engine chạy theo seed: cùng seed và cùng bot cho cùng replay, trùng byte. Mọi ngẫu nhiên đi qua `Rng` của
  `src/engine/rng.ts`; không dùng `Math.random` hay thời gian trong engine và bot. Bot chỉ thấy `Observation`; tiền
  của người khác và thẻ đã bỏ là thông tin ẩn.
- `src/engine`, `src/bots`, `src/replay`, `src/sim`, `src/rules` phải chạy được trong trình duyệt: không import
  `node:*`, không dùng `process` hay `Buffer`. `npm run typecheck` kiểm điều này bằng `tsconfig.browser.json`. Phần
  cần Node đặt ở `src/tools/` hoặc `scripts/`.
- `npm run sim -- --players N --games G --seed S [--bots a,b,...] [--out file]` chạy nhiều ván và báo nước đi bất hợp
  lệ bằng exit 1.
- `npm run train` (self-play tiến hoá tham số), `npm run tournament` (đấu giải xoay ghế) và `npm run bench` (ván mỗi
  giây); lệnh mẫu kèm tham số ở `README.md`, mọi tuỳ chọn ở `-- --help`. Lõi ở `src/sim/evolve.ts` và
  `src/sim/tournament.ts`, chạy được trong trình duyệt; worker thread ở `src/tools/pool.ts`. Kết quả vào `runs/` (không
  commit). `summary.json` phải trùng byte khi cùng tham số và seed, với mọi số worker; thời gian và mọi thứ phụ thuộc
  máy ghi vào `timing.json`.
- Visualizer ở `src/ui/` (Preact, Vite): `npm run dev` mở nó, `npm run test:ui` chạy Playwright ở desktop và 390 px
  (lần đầu `npx playwright install chromium`). Logic đặt ở `src/ui/model/`, không dùng DOM, test bằng Vitest; component
  ở `src/ui/components/`. `src/ui/tsconfig.json` có DOM và JSX, và `tsconfig.json` loại `src/ui`. Màu là token CSS trong
  `src/ui/styles.css`, có bản cho theme tối; luật đọc từ `RULES`, không chép vào giao diện. Loại tiệm hiện bằng
  biểu tượng SVG vẽ riêng, tra theo id trong `src/ui/model/shop-icons.ts` (không dùng hình của board game, không tải
  thư viện icon); spec thêm loại tiệm thì vẽ thêm hình, vì `tests/ui-model.test.ts` đòi mỗi loại một hình riêng.
- Trang không được tải gì từ mạng (không CDN, không font ngoài, không fetch) vì `npm run build:artifact` build nó thành
  `dist/chinatown.html`, một file HTML tự chứa mở thẳng từ đĩa (`scripts/build-artifact.ts`: `vite build` trong bộ
  nhớ rồi nhúng script và stylesheet bằng `src/tools/artifact.ts`). Lệnh dừng với exit 1 khi bundle có chunk thứ hai
  hay file không nhúng được, có src hay href ra mạng, có lời gọi mạng, quá 16 MB hay thiếu title.
  `npm run test:artifact` build rồi chạy các spec của `tests/ui/` trên file đó qua file://, chặn và đánh trượt mọi yêu
  cầu ra ngoài file (`tests/ui/app.ts`); spec mới mở trang bằng `page.goto(appUrl("#..."))` để chạy được cả hai chế
  độ. Agent tự đăng file build thành artifact, không hỏi trước.
- Bài tập (`#bai-tap`): `src/ui/model/drill.ts` sinh câu theo seed từ ván thật của bot `random`, đáp án và lời giải
  gọi `src/valuation/`; `src/ui/model/leitner.ts` giữ hộp Leitner và thống kê trong localStorage, mọi lần đọc ghi bọc
  try/catch. Đổi cách sinh câu thì cùng seed ra câu khác; test so đáp án với mô-đun định giá trên nhiều seed.
- Chế độ chơi (`#choi`): `src/ui/model/play.ts` (`PlaySession`) chạy engine với một ghế người và bot ở các ghế khác,
  mỗi bot có luồng ngẫu nhiên như `runGame`; `src/ui/model/coach.ts` chấm từng offer người chơi soạn hay nhận chỉ từ
  `Observation` của ghế đó (λ đều, chưa tính quyền chọn) và tìm thương vụ bị bỏ lỡ có G lớn nhất mỗi năm. Mọi con số
  của huấn luyện viên lấy từ `src/valuation/`. `tests/play.test.ts` so với mô-đun định giá; `tests/ui/play.spec.ts`
  chơi trọn một ván trong trình duyệt song song với cùng ván trên Node.
- Bot heuristic, huấn luyện viên và bài tập dùng chung một mô-đun định giá, `src/valuation/` (chạy được trong trình
  duyệt, `tsconfig.browser.json` kiểm); không tính lại giá trị biên, G, W hay vùng giá ở chỗ khác. Công thức và chứng
  minh ở `../chinatown-harness/research/chien-thuat-thuong-luong.md` và `research/2026-10-07-cong-thuc-thuong-vu/`.
  `tests/valuation-golden.test.ts` tái tạo mọi ca của `rules/golden-cases.json` bằng số hữu tỉ chính xác; thêm ca
  chuẩn thì thêm ở harness, không chép số vào test.
- Bot ở `src/bots/`: `random`, `heuristic`, `parametric`. Heuristic là bot chính sách (`src/bots/policy.ts`) với
  vector mặc định của `src/bots/params.ts`; parametric là cùng bot đó với vector bất kỳ, nên vector mặc định phải chơi
  trùng heuristic từng quyết định (`tests/bots.test.ts` kiểm). Thêm tham số thì thêm vào `POLICY_PARAM_SPECS` kèm cận
  và giá trị mặc định giữ hành vi cũ. Bot không giữ trạng thái giữa các quyết định ngoài cache của hàm thuần trên quan
  sát. `npm run sim -- --players 4 --bots heuristic,random,random,random --games 500 --seed 3` là phép đo bot heuristic.
- Plan đang làm: `tu-choi-va-luyen-tap` trên hub, dự án `chinatown` (`evo harness show tu-choi-va-luyen-tap` từ
  harness). Ghi tiến độ bằng `evo harness step` từ harness, kèm `chinatown-lab@<sha>` trong evidence.
- Tên hàm, biến, comment viết tiếng Anh; giao diện và tài liệu viết tiếng Việt có dấu đầy đủ. Không dùng ký tự middle
  dot (U+00B7) làm dấu phân cách.
- Agent tự tạo nhánh, commit, push, mở PR, merge vào `main`, deploy, đăng artifact, tag release, không hỏi trước (từ
  2026-10-20); code vẫn đi qua nhánh và PR. Từ 2026-10-22 agent tự làm cả xoá dữ liệu, force-push nhánh mặc định, đổi
  database production, tạo hay xoay credential. Chỉ hỏi người dùng khi thật cần: hai hướng trái nhau mà code, plan
  hay lịch sử không cho biết bên nào đúng, hoặc việc sẽ làm mất việc của người khác.
- Trước việc không hoàn tác được (xoá hay ghi đè dữ liệu, lịch sử, database) phải có bản backup khôi phục được tạo
  trong 24 giờ, chưa có thì tạo trước. Giá trị credential không in vào transcript, commit, chat hay log.
