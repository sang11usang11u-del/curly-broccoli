# 동림주류 거래처 관리 지도 (웹판)

동림주류 영업 담당자용 거래처 지도 웹페이지입니다. 링크를 받은 사람이 브라우저에서 바로 열어 쓸 수 있습니다.

- 주소: https://sang11usang11u-del.github.io/donglim-client-map/
- 검색엔진 색인 방지: `robots.txt` + `<meta name="robots" content="noindex, nofollow">`

## 파일

| 파일 | 내용 |
| --- | --- |
| `index.html` | 화면 골격·스타일 |
| `app.js` | 지도·목록·검색·상세 시트 동작 |
| `data.js` | 거래처 694곳 데이터 (상호·대표자·연락처·주소·좌표·담당·최종거래) |
| `dongs.js` | 동네 기준점 좌표 |
| `geo.js` | 부산·경남 해안선·경계 지도 데이터 |

## 메모 저장

상세 시트의 메모는 브라우저 `localStorage`에 저장됩니다. 기기·브라우저마다 따로 저장되며 서버로 보내지 않습니다.
