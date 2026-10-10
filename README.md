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
| `npm run typecheck` | `tsc` chế độ strict, không sinh file; chạy ba lần: `tsconfig.json` cho mọi thứ trừ `src/ui`, `tsconfig.browser.json` cho phần phải chạy được trong trình duyệt (không có kiểu Node), `src/ui/tsconfig.json` cho visualizer (có DOM và JSX, không có kiểu Node) |
| `npm test` | Vitest chạy `tests/**/*.test.ts` |
| `npm run sim -- --players 4 --games 50 --seed 1` | Chơi nhiều ván giữa các bot, in số ván thắng, tỉ lệ thắng kèm khoảng tin cậy Wilson 95% và điểm trung bình theo ghế. Ván thứ i có seed S + i |
| `npm run sim -- --players 4 --bots heuristic,random,random,random --games 500 --seed 3` | Bot heuristic đấu ba bot ngẫu nhiên; tên bot là `random`, `heuristic`, `parametric` |
| `npm run sim -- --players 4 --games 1 --seed 7 --out runs/a.replay.json` | Ghi replay của ván; nhiều ván thì ghi `runs/a-<seed>.replay.json` cho từng ván |
| `npm run train -- --generations 3 --population 8 --games-per-eval 20 --seed 1` | Tiến hoá vector tham số của bot `parametric` bằng self-play, chơi song song bằng worker thread; ghi `runs/<run-id>/summary.json` (xếp hạng từng thế hệ, vòng cuối, tham số tốt nhất), `best.json` (tham số tốt nhất) và `timing.json` (thời gian, ván mỗi giây). Cùng tham số và seed thì `summary.json` trùng byte với mọi số worker. `-- --help` liệt kê mọi tuỳ chọn |
| `npm run tournament -- --bots heuristic,random,runs/<run-id>/best.json --games 2000 --seed 1` | Đấu giải giữa các bot có tên hoặc file tham số, xoay ghế; in tỉ lệ thắng và điểm tương đối kèm khoảng tin cậy 95%, tách theo ghế, và ảnh hưởng của ghế; ghi `summary.json`, `timing.json` và replay của vài ván đầu vào `runs/tournament-<thời điểm>-s<seed>/` hoặc `--out` |
| `npm run bench` | In số ván mỗi giây ở một luồng và với worker cho vài đội hình, và ước thời gian một giải 2000 ván |
| `npm run replay-schema` | Sinh lại `schemas/replay.schema.json` từ `src/replay/schema.ts`; `-- --check` chỉ so |
| `npm run dev` | Mở visualizer ở http://localhost:5173: nạp replay hoặc mô phỏng từ seed, tua theo năm và pha; `#choi` mở chế độ chơi với bot, `#bai-tap` mở bài tập tính nhanh |
| `npm run test:ui` | Playwright chạy visualizer trong Chromium ở desktop và 390 px: nạp replay, tua qua mọi pha, so bàn, tiền và điểm cuối với replay. Lần đầu cần `npx playwright install chromium` |
| `npm run build:artifact` | Build trang (xem replay, chơi với bot, bài tập) thành `dist/chinatown.html`, một file HTML tự chứa mở thẳng từ đĩa, không tải gì từ mạng; in kích thước. Exit 1 khi file còn trỏ ra ngoài, có lời gọi mạng, quá 16 MB hay thiếu title |
| `npm run test:artifact` | Build như trên rồi chạy các test của `npm run test:ui` trên `dist/chinatown.html` mở qua file://, không server, ở desktop và 390 px; mọi yêu cầu ra ngoài file bị chặn và làm test trượt |

`sync-rules` tìm harness theo thứ tự: `--harness <thư mục>`, biến môi trường `CHINATOWN_HARNESS`, rồi
`../chinatown-harness`.

## Luật trong code

`rules/` là bản sao đã commit của `spec/` trong harness. Không sửa tay: đổi luật trong harness theo `spec/README.md`
ở đó, rồi `npm run sync-rules` ở đây. CI (GitHub Actions, `.github/workflows/ci.yml`, mỗi pull request) không có
harness bên cạnh nên job `check` chạy typecheck và test trên bản sao đã commit; job `ui` chạy `npm run test:ui` và
`npm run test:artifact`. `python3 scripts/verify_seams.py` trong harness kiểm hai bản sao trùng byte với `spec/`.

Code đọc luật qua `src/rules/`, không chép hằng số luật vào code:

- `RULES` trong `src/rules/index.ts`: luật kiểu `Rules`, kiểm khi nạp và đóng băng sâu.
- `GOLDEN_CASES` trong `src/rules/golden.ts`: ca chuẩn cho test của mô-đun định giá.
- `src/rules/schema.ts`: bộ kiểm. Nhận đúng dạng `spec_version` 1, từ chối khoá lạ, kiểm cấu trúc (Bảng 1 đủ mọi số
  người và mọi năm, Bảng 2 đủ mọi cỡ tiệm, lô đánh số liền từ 1) và báo mọi chỗ sai kèm đường dẫn trong file.

## Engine và replay

`src/engine/` chơi một ván từ một seed, như một máy trạng thái hỏi từng ghế quyết định (`Game.request`,
`Game.submit`). Mỗi năm chạy các pha theo `phases` trong spec: chia thẻ lô theo Bảng 1 (giữ `kept` thẻ, thẻ bỏ về chồng
rồi xáo lại), rút ô, giao dịch, đặt ô lên lô trống của mình, thu nhập từng tiệm (tiệm vượt cỡ tách thành các tiệm đủ
cỡ và phần dư, kề cạnh chỉ trong cùng khu). Hết năm cuối, ô và lô thừa tính theo giá trị trong spec (0); nhiều tiền nhất thắng, hoà thì xét số ô
trên bàn.

Giao dịch ở bàn thật là tự do và đồng thời; engine thay bằng một giao thức xác định: tối đa `--max-trade-rounds` vòng
(mặc định 10), mỗi vòng từng ghế lần lượt đưa một offer nguyên khối giữa hai hoặc ba người (lô trống hoặc có ô, ô trên
tay, tiền theo bội của tờ nhỏ nhất) hoặc bỏ qua; offer chỉ thực hiện khi mọi bên còn lại đồng ý. Pha dừng khi mọi người
bỏ qua liên tiếp. Ghế đi đầu năm y là (y - 1) mod số người. Các quyết định đồng thời ở bàn thật (giữ thẻ, đặt ô, trả lời
cùng một offer) được hỏi lần lượt, nhưng ghế sau không thấy lựa chọn của ghế trước.

Bot chỉ nhận `Observation`: bàn, ô trên tay mọi người, số ô còn trong túi, số thẻ trong chồng, lịch sử offer, thu nhập
từng năm và tiền của chính mình. Tiền người khác và thẻ đã bỏ không có trong đó; test so quan sát của hai trạng thái chỉ
khác nhau ở phần ẩn.

Mọi ngẫu nhiên đi qua `Rng` (sfc32) của seed ván, mỗi nguồn một luồng riêng: chồng thẻ, túi ô, từng bot. Mỗi ván ra một
replay theo `schemas/replay.schema.json`: config và seed, sự kiện chia thẻ và rút ô, mọi quyết định, thu nhập từng tiệm,
trạng thái bàn sau mỗi pha và kết quả. `replayGame` chạy lại engine với các quyết định trong replay và đòi ra đúng từng
sự kiện; `tests/fixtures/4p-seed7.replay.json` giữ cho replay cũ vẫn phát lại được.

Repo này sở hữu định dạng replay. Nguồn là zod schema trong `src/replay/schema.ts`; đổi nó thì chạy
`npm run replay-schema`, rồi `python3 scripts/verify_seams.py` trong harness: nó kiểm file JSON Schema (draft 2020-12),
`tests/fixtures/*.replay.json` và replay đang lưu ở `research/` theo schema đó.

## Bot

Ba bot, gọi theo tên trong `--bots` của `npm run sim` (`src/bots/index.ts`):

- `random`: quyết định ngẫu nhiên hợp lệ, là mốc để so.
- `heuristic`: làm theo quy trình trong `research/chien-thuat-thuong-luong.md` của harness. Mỗi lượt giao dịch nó lập
  bảng giá trị biên của mọi lô và ô với mọi người (`valueTable`), tìm cơ hội mua, bán, đổi chéo và chuỗi B → mình → C
  làm bằng một giao dịch ba bên cùng lúc, xếp theo điểm (1 − λ)G/2 (ưu tiên món hoàn tất hay nối tiệm, đổi chéo mà hai
  bên cùng hoàn tất, cộng λG khi mua để chặn, đấu giá khi hai người cùng cần món của mình), rồi định giá vài cơ hội tốt
  nhất bằng ΔV chính xác của `valueOffer`: mở ở giới hạn của đối tác cộng 1/4 quãng tới giá chia đôi, mỗi lần cùng
  thương vụ bị từ chối trong năm thì nhượng thêm về giá chia đôi, năm cuối nhượng nhanh hơn vì món không đặt được sẽ về
  0. Nhận offer khi W của mình dương. λ theo hạng điểm dự kiến của đối thủ, tiền suy từ lịch sử công khai
  (`publicMoney`). Khi giữ thẻ lô và khi đặt ô, nó cân quyền chọn của lô trống (Δ × Σ Pr[T ≤ s] trên túi còn lại) và
  giá trị của cụm lô trống kề nhau; nó để trống một lô khi quyền chọn của lô đáng hơn đặt ô ngay.
- `parametric`: cùng bot đó (`src/bots/policy.ts`), mọi con số kinh nghiệm lấy từ một vector (`POLICY_PARAM_SPECS`
  trong `src/bots/params.ts`, mỗi số có cận dưới, cận trên và giá trị mặc định): cách đặt λ, tỉ lệ giá mở, tốc độ và
  mức nhượng, số lần thử một thương vụ, ngưỡng nhận và ngưỡng đưa offer, mức bán tháo năm cuối, đấu giá, độ hăng chặn,
  trọng số chuỗi, ưu tiên đổi chéo và hoàn tất tiệm, trọng số quyền chọn và cụm lô, ngưỡng giữ lô chờ. Gọi theo tên
  thì dùng vector mặc định và chơi trùng `heuristic` từng quyết định; `parametricSeat(name, vector)` và
  `parsePolicyParams` (vector hoặc object tên: giá trị) cho vector khác.

Bot chỉ nhận `Observation` và không giữ trạng thái giữa các quyết định ngoài cache của hàm thuần trên quan sát, nên
cùng một yêu cầu luôn cho cùng quyết định. `tests/bots.test.ts` kiểm: mọi bot chơi trọn ván 3, 4, 5 người hợp lệ;
vector mặc định chơi trùng heuristic; quyết định không đổi khi chỉ phần ẩn đổi (tiền người khác, thẻ chia cho người
khác, thứ tự chồng thẻ và túi); trên các ca dựng tay theo chien-thuat-thuong-luong.md, giá mở, nhượng, sàn khi trả
lời, giá bán, chuỗi ba bên, giữ thẻ lô và giữ lô chờ đúng như tính tay.

## Self-play và giải đấu

Lõi ở `src/sim/` (chạy được trong trình duyệt); phần song song ở `src/tools/pool.ts`. Một ván là dữ liệu thuần
(`GameTask`: số người, seed, bot từng ghế theo tên hoặc vector), nên worker thread chơi được rồi gửi kết quả về. Kết
quả trả theo thứ tự ván, không theo thứ tự worker xong, nên số liệu không phụ thuộc số worker (`--workers 1` chơi
ngay trong tiến trình).

- Điểm tương đối của một ghế là điểm của nó trừ điểm trung bình của các ghế còn lại trong ván. Tỉ lệ thắng tính ván
  hoà k người là 1/k cho mỗi người, khoảng tin cậy Wilson 95%; điểm tương đối kèm nửa độ rộng khoảng 95% theo phân phối
  chuẩn.
- `npm run tournament`: với K bot theo thứ tự `--bots`, ván i có seed S + i và ghế s là bot thứ (i + s) mod K, nên cứ
  K ván liền nhau thì mỗi bot ngồi mỗi ghế đúng một lần. Một tên có thể lặp lại trong `--bots` để một bot ngồi hai ghế;
  file tham số là vector, object tên: giá trị (như `best.json`) hoặc `summary.json` của `npm run train`, ghi
  `tên=file` để đặt tên.
- `npm run train` (`src/sim/evolve.ts`): thế hệ 0 là vector mặc định và các đột biến của nó. Mỗi thế hệ, mọi cá thể
  chơi cùng các ván (cùng seed, cùng đối thủ): ở ván j cá thể ngồi ghế j mod N, các ghế khác lần lượt là đối thủ cố
  định (`--opponents`, mặc định `heuristic,random`) và nhà vô địch của vài thế hệ trước (`--hall-of-fame`). Xếp theo
  điểm tương đối trung bình (`--fitness wins` thì theo tỉ lệ thắng). Thế hệ sau giữ nguyên vài cá thể tốt nhất (đánh
  giá lại trên seed mới) và sinh phần còn lại bằng chọn cha mẹ từ nửa trên, lai đều và đột biến Gauss theo phần của
  khoảng mỗi tham số, bước giảm dần. Vòng cuối cho nhà vô địch mọi thế hệ và vector mặc định đấu đối thủ cố định trên
  seed mới; người đứng đầu là tham số tốt nhất. Mọi ngẫu nhiên đi qua `Rng` từ seed của lượt chạy.
- Một vector giữ nhiều lô trống và nhiều ô trên tay (`holdFactor` cao) làm phương án đặt ô của mô-đun định giá tìm lâu,
  nhất là ván 3 người: một ván có thể mất vài giây thay vì vài chục mili giây.

## Mô-đun định giá

`src/valuation/` là nơi duy nhất tính giá trị thương vụ; bot heuristic, huấn luyện viên và bài tập đều gọi nó. Công
thức theo `research/chien-thuat-thuong-luong.md` của harness. Giá, W, xác suất và quyền chọn là số hữu tỉ chính xác
(`Rational`, dựa trên bigint); giá trị theo năm là số nguyên.

Từ một trạng thái ván (`positionOf(observation)`, hoặc `buildPosition` khi dựng tay):

- `seatPlan`: cách đặt ô trên tay lên lô trống của mình cho thu nhập năm cao nhất. Đây là mốc của mọi giá trị biên
  (phương án tốt nhất khi không ký, không phải hiện trạng). Tìm chính xác bằng cách tách lô trống thành các nhóm độc
  lập rồi ghép theo số ô trên tay; nhóm quá lớn thì dùng phương án tham lam và báo `exact: false`. Lô trống không kề
  lô nào của ghế nhận các ô lẻ còn lại mà không qua tìm kiếm. Phương án chỉ phụ thuộc lô của ghế, ô trên các lô đó và
  tay bài, nên `planPlacement` giữ phương án đã tính trong một cache có giới hạn.
- `valueTable`, `itemValue`: giá trị biên của mọi lô và ô với mọi người, kể cả lô nối hai cụm. `transferValue`,
  `bestUse`: G của một chuyển giao và người dùng tốt nhất.
- `valueOffer`, `offerW`: ΔV của mọi người và W của một offer với trọng số λ đều (`uniformWeights`) hoặc theo hạng
  điểm dự kiến (`rankWeights`, `projectedScores`); `publicMoney` suy tiền của mọi người từ lịch sử công khai.
- `dealPricesOf`: trần, sàn, giá chia đôi và giá mở theo vai. `chainOf`: điều kiện và giá của chuỗi ba bên.
  `blockOf`: giá trần khi chặn. `lotOption`, `completionOdds`: quyền chọn giữ lô chờ ô theo tổng Pr[T ≤ s] với phân
  phối siêu bội trên túi còn lại, so với `placeNowValue`.

Phần kinh nghiệm là tham số (`valuationParams`): hệ số giá mở 1/4, trọng số λ theo hạng, giới hạn tìm kiếm khi đặt ô.
`tests/valuation-golden.test.ts` đọc `rules/golden-cases.json` và tái tạo mọi ca; `tests/valuation-state.test.ts`
dựng các ca đó trên bàn, so phương án đặt ô với tìm kiếm vét cạn trên ván thật và kiểm tiền suy ra khớp tiền thật.

## Visualizer

`npm run dev` mở trang xem replay (Preact và Vite, mã ở `src/ui/`). Nạp replay bằng nút chọn file hoặc thả file vào
trang, hoặc mô phỏng một ván ngay trong trình duyệt từ số người, seed và bot (`random` hay một tên mỗi ghế, như
`--bots` của `npm run sim`); cùng tham số thì ra đúng replay mà `npm run sim` ghi, và nút Lưu replay ghi lại file đó.
Mỗi replay nạp vào đều được engine phát lại; replay đúng dạng mà không phát lại được vẫn hiện, kèm lý do.

- Tua: nút về đầu, lùi hay tới một năm, lùi hay tới một pha, tự chạy, tới cuối; thanh trượt qua mọi khung (trước khi
  chia, rồi sau từng pha của từng năm); chip chọn năm (giữ pha) và chip chọn pha trong năm. Phím mũi tên đi từng pha,
  Shift với mũi tên đi từng năm, Home và End về hai đầu.
- Bàn: 6 khu và 85 lô vẽ từ lưới trong `rules/rules.json`; lô mang màu chủ, ô cửa hàng hiện biểu tượng của loại,
  ô cùng tiệm nối với nhau, tiệm có phần đủ cỡ tô vàng, lô đổi trong pha có viền đứt. Bấm một lô để xem chủ, ô và tiệm.
  Mục "Biểu tượng 12 loại tiệm" dưới bàn liệt kê biểu tượng, tên và cỡ đủ của từng loại; trang nhớ mục đó đang mở hay
  đóng trong localStorage.
- Biểu tượng loại tiệm: hình vẽ riêng cho lab (`src/ui/model/shop-icons.ts`, theo id trong spec), không lấy từ hình
  của board game, một màu theo theme, nhúng thẳng vào trang bằng SVG. Photo là máy ảnh, Tea House ấm trà, Sea Food
  con cua, Jewellery viên kim cương, Tropical Fish cá thần tiên có sọc, Florist bông hoa, Take Out hộp giấy đựng đồ ăn
  có quai, Laundry máy giặt, Dim Sum hai bánh bao trong xửng hấp, Antiques bình gốm hai quai, Factory nhà máy có ống
  khói, Restaurant bát mì và đôi đũa. Bàn, ô trên tay, offer, bộ soạn offer, chỗ đặt ô, bảng thu nhập, huấn luyện
  viên và bài tập dùng chung các biểu tượng này (`src/ui/components/shop-icon.tsx`). Mỗi biểu tượng là một ảnh có
  tên loại làm tên truy cập và tooltip. Loại tiệm mới trong spec mà chưa có hình thì hiện mặt tiền cửa hàng.
- Người chơi: tiền, ô trên tay, số lô, thu nhập năm và tổng. Tiền là bí mật theo spec nên mặc định chỉ hiện tiền của
  ghế đang chọn ở "Góc nhìn"; nút bên cạnh hiện hoặc ẩn tiền người khác (nhớ trong localStorage khi trình duyệt cho).
- Thẻ Pha này (thẻ lô được chia và giữ, ô rút, offer, chỗ đặt, thu nhập), Giao dịch (nhật ký offer của năm hoặc cả ván
  tới lúc đó) và Thu nhập (từng tiệm năm đó, hay dự kiến nếu chưa tính, và thu nhập từng ghế theo năm). Khung cuối hiện
  kết quả ván.
- Dùng được ở bề rộng 390 px; màu là token CSS, theo theme sáng hay tối của hệ thống. Trang không tải gì từ mạng.

Phần tính toán của trang (`src/ui/model/`) không đụng DOM nên `npm test` kiểm nó trên Node; `tests/ui/` là test
Playwright của `npm run test:ui`, chạy `npm run dev` ở cổng 4179.

## Chơi với bot

Nút Chơi với bot ở đầu trang (địa chỉ `#choi`) mở một ván mà bạn ngồi một ghế (đánh số từ 0), bot ngồi các ghế còn
lại; chọn số người, seed và bot từng ghế. Mỗi yêu cầu của ghế bạn hiện thành một bảng: chọn thẻ lô để giữ, soạn offer
(lô, ô trên tay và tiền, với một hoặc hai người; bấm lô trên bàn để điền nhanh) hay bỏ qua lượt, đồng ý hay từ chối
offer bot gửi, đặt ô lên lô trống (có nút điền phương án tốt nhất của `seatPlan`). Engine kiểm mọi quyết định; quyết
định sai luật hiện lý do và ván vẫn chờ. Tiền người khác mặc định ẩn; bấm nút thì hiện số suy từ lịch sử công khai.

Huấn luyện viên (`src/ui/model/coach.ts`) chấm từng offer bạn soạn hay nhận, chỉ từ quan sát của ghế bạn: giá trị biên
mỗi năm của từng lô và ô trong offer (người đưa mất, người nhận được), G của offer, ΔV và W của mọi bên với λ đều
1/(N − 1), chưa tính quyền chọn; với thương vụ hai bên là trần, sàn, giá chia đôi và giá mở theo vai, với chuỗi một
món qua ba người là sàn của B, trần của C và giá chia đều. Mức chấm: tốt khi W của bạn không thấp hơn W ở giá chia
đôi (chuỗi: một phần ba tổng W), ổn khi W dương nhưng thấp hơn, thiệt khi W không dương. Hết ván, trang tổng kết so W
thực của từng thương vụ với W ở giá chia đôi và nêu, cho mỗi năm, thương vụ một lô hay một ô giữa bạn và một người
khác có G lớn nhất lúc đầu pha giao dịch mà không offer nào thực hiện, kèm giá chia đôi. Ván đã chơi lưu được thành
replay hoặc mở ngay trong trình xem. Cùng seed, cùng bot và cùng quyết định thì ra cùng ván; ghế bạn quyết định như
bot heuristic thì các sự kiện của ván trùng với ván `npm run sim` chơi (`tests/play.test.ts`).

## Bài tập tính nhanh

Nút Bài tập ở đầu trang (địa chỉ `#bai-tap`) mở chế độ luyện tính nhanh. Mỗi câu lấy từ một ván thật: seed của câu
chọn số người, seed ván và một năm, engine chơi ván đó với bot `random` (đúng ván `npm run sim` chơi với seed ván ghi
ở đầu câu) tới lượt giao dịch đầu năm hoặc pha đặt ô, rồi hỏi một trong bảy loại: giá trị biên của một lô hay một ô
với một ghế, G của một chuyển giao, sàn, trần, giá chia đôi, giá mở của một thương vụ (λ đều), và lô tốt nhất cho
một ô khi các ô còn lại cũng đặt tốt nhất. Đáp án và từng bước của lời giải lấy từ `src/valuation/`; giá đúng khi lệch
không quá 1/2 nghìn đô, giá trị biên và G phải đúng số. Câu ưu tiên món nối hay hoàn tất tiệm và chỉ hỏi về ghế có tay
bài vừa sức tính nhẩm (tối đa 8 ô trên tay và 6 lô trống).

Mỗi câu bấm giờ; sau khi trả lời trang chấm, hiện đáp án và lời giải. Lượt có 10 câu. Hộp Leitner theo loại câu: đúng
thì lên một hộp, sai thì về hộp 1 và câu sai được hỏi lại; hộp b lặp sau 2, 4, 8, 16, 32 câu. Độ chính xác, thời gian
trung bình và hộp của từng loại lưu trong localStorage; trình duyệt chặn thì vẫn chạy, tiến độ giữ tới khi đóng trang.
Cùng seed câu hỏi và cùng tiến độ thì ra cùng câu (`generateDrill(seed, kind)` trong `src/ui/model/drill.ts`, lịch
trong `src/ui/model/leitner.ts`). `tests/drills.test.ts` so đáp án với mô-đun định giá trên câu sinh từ nhiều seed;
`tests/ui/drills.spec.ts` làm một lượt 10 câu trong trình duyệt.

## File HTML chạy offline

`npm run build:artifact` (`scripts/build-artifact.ts`) chạy `vite build` với `vite.config.ts`, giữ kết quả trong bộ
nhớ, rồi nhúng script và stylesheet vào HTML (`src/tools/artifact.ts`): ra `dist/chinatown.html`, khoảng 295 KiB,
chứa trình xem replay, chế độ chơi và bài tập. Chrome không chạy module script nạp từ `file://` nên bundle phải nằm
trong trang; script nhúng vẫn là module, chạy sau khi trang được đọc xong. Ảnh hay font mà CSS hoặc code import sẽ
thành data: URL. Lệnh dừng với exit 1 khi bundle có chunk thứ hai hay file không nhúng được, khi trang còn src hay
href ra mạng hay tới file khác (trừ liên kết văn bản), url() hay @import ra ngoài, lời gọi mạng (fetch,
XMLHttpRequest, WebSocket, EventSource, sendBeacon), khi file quá 16 MB hay thiếu thẻ title.

`npm run test:artifact` chạy lại các test Playwright của `tests/ui/` trên file đó qua `file://`
(`playwright.artifact.config.ts`): nạp và tua replay, mô phỏng từ seed và lưu replay, một lượt bài tập có tải lại
trang, một ván chơi trọn, cả khi localStorage bị chặn. `tests/ui/app.ts` chặn mọi yêu cầu không phải `file:`, `data:`
hay `blob:` và đánh trượt test có yêu cầu đó. File build chỉ sinh ra ở máy; đăng nó thành artifact là việc riêng, khi
Bình yêu cầu.

## Triển khai

Bản web chạy ở https://chinatown.omelet.tech, trên Railway (project `chinatown`, service `web`). `Dockerfile` build
`dist/chinatown.html` bằng `npm run build:artifact` trong image Node 22 rồi đưa nó thành `index.html` của Caddy
(`deploy/Caddyfile`, nghe cổng `PORT` mà Railway cấp); `railway.json` chọn builder Dockerfile và kiểm sức khoẻ ở `/`.
Deploy lại từ thư mục lab bằng `railway up --service web` với project token của project đó. DNS của `omelet.tech`
nằm ở Cloudflare: `chinatown` là CNAME tới domain Railway của service, kèm bản ghi TXT `_railway-verify.chinatown`.
Thử image ở máy: `docker build -t chinatown-web . && docker run --rm -e PORT=8080 -p 8080:8080 chinatown-web`.

## Cấu trúc

```
rules/          bản sao spec của harness (không sửa tay)
schemas/        replay.schema.json, sinh từ src/replay/schema.ts
src/rules/      kiểu Rules, bộ kiểm khi nạp, RULES và GOLDEN_CASES
src/engine/     engine luật, bộ sinh số có seed, quan sát của bot (chạy được trong trình duyệt)
src/bots/       bot theo tên (random, heuristic, parametric) và vector tham số của bot chính sách
src/replay/     định dạng replay, ghi replay, phát lại
src/sim/        chạy nhiều ván và thống kê, giải đấu xoay ghế, tiến hoá tham số (chạy được trong trình duyệt)
src/valuation/  mô-đun định giá: giá trị biên, G, W, vùng giá, quyền chọn, chuỗi, chặn (chạy được trong trình duyệt)
src/tools/      công cụ chạy trên Node (sync-rules, worker thread chơi song song, tuỳ chọn dòng lệnh)
src/ui/         visualizer, chế độ chơi và bài tập (Preact): model/ tính không cần DOM, components/ vẽ; tsconfig riêng có DOM
scripts/        điểm vào của các lệnh npm
tests/          test Vitest; tests/fixtures/ giữ replay mẫu; tests/ui/ là test Playwright của npm run test:ui và test:artifact
dist/           chinatown.html của npm run build:artifact (không commit)
```
