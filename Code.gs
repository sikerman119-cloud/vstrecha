/**
 * Бэкенд опроса «Встреча выпускников» для Google Apps Script.
 *
 * Установка (5 минут, всё бесплатно):
 * 1. Создай таблицу Google Sheets: sheets.new
 * 2. В таблице: Расширения → Apps Script. Удали всё в редакторе и вставь этот файл целиком.
 * 3. Сохрани (Ctrl+S).
 * 4. В правом верхнем углу: «Развёртывание» → «Новое развёртывание» →
 *    тип «Веб-приложение» → «Кто имеет доступ»: «Все» → Развернуть → разреши доступ.
 * 5. Скопируй URL веб-приложения (заканчивается на /exec).
 * 6. В index.html в блоке CONFIG впиши ОДИН И ТОТ ЖЕ URL в оба поля:
 *      collectUrl: "https://script.google.com/macros/s/XXXXX/exec",
 *      readUrl:    "https://script.google.com/macros/s/XXXXX/exec"
 *    (один адрес работает и на сохранение, и на чтение).
 * 7. Заново выложи index.html на GitHub Pages.
 *
 * Если меняешь этот скрипт: «Развёртывания» → «Управлять развёртываниями» →
 * «Изменить» (карандаш) → «Версия: Новая» → Развернуть. Адрес /exec не изменится.
 *
 * Удаление ответа: POST {"type":"delete","id":"..."} — удаляет строку с таким id.
 *
 * Каждая новая строка ответов хранится в листе «Ответы» целиком (JSON),
 * плюс читаемые колонки: имя, контакт, калининград, придёт, даты.
 */

var SHEET_NAME = 'Ответы';

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['Когда', 'Имя', 'Контакт', 'Калининград', 'Город', 'Придёт',
                  'Даты НГ', 'Удобные даты', 'Гостей', 'Комментарий', 'JSON']);
    sh.setFrozenRows(1);
  }
  return sh;
}

// Сохранение ответа от анкеты (POST) и удаление по id.
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);

    if (body.type === 'delete') {
      var shD = getSheet_();
      var vals = shD.getDataRange().getValues();
      var removed = 0;
      for (var i = vals.length - 1; i >= 1; i--) {
        try {
          var old = JSON.parse(vals[i][10]);
          if (old && old.id === body.id) { shD.deleteRow(i + 1); removed++; }
        } catch (ignore) {}
      }
      return json_({ ok: true, removed: removed });
    }

    var rec = body.rec || body;
    if (!rec || !rec.name) return json_({ ok: false, error: 'no name' });

    var sh = getSheet_();
    sh.appendRow([
      new Date(),
      rec.name,
      rec.contact || '',
      rec.kal || '',
      rec.city || '',
      rec.attend || '',
      (rec.days || []).join(','),
      [(rec.ng || []).join(','), rec.ngDates || ''].filter(Boolean).join(' '),
      String(rec.guests == null ? '' : rec.guests),
      rec.comment || '',
      JSON.stringify(rec)
    ]);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

// Чтение всех ответов для страницы «Итоги» (GET).
function doGet(e) {
  try {
    var sh = getSheet_();
    var values = sh.getDataRange().getValues();
    var recs = [];
    for (var i = 1; i < values.length; i++) {
      var raw = values[i][10]; // колонка JSON
      if (!raw) continue;
      try { recs.push(JSON.parse(raw)); } catch (ignore) {}
    }
    return json_({ ok: true, recs: recs, count: recs.length });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
