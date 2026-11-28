
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const name = String(data.name || "").trim();
    const email = String(data.email || "").trim();
    const event = String(data.event || "").trim();
    const date = String(data.date || "").trim();
    const comment = String(data.comment || "").trim();

    if (!name || name.length > 100 ||
        !email || email.length > 150 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !event || event.length > 200 ||
        !date || comment.length > 1000) {
      throw new Error("Проверьте заполнение полей");
    }

    const sheet = SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName("Заявки");
    if (!sheet) throw new Error('Лист "Заявки" не найден');

    const lastRow = sheet.getLastRow();
    let maxId = 0;

    if (lastRow >= 2) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1)
        .getValues().flat();
      ids.forEach(id => {
        if (Number(id) > maxId) maxId = Number(id);
      });
    }

    const requestId = maxId + 1;
    const timestamp = new Date();

    sheet.appendRow([
      requestId, timestamp, name, email,
      event, date, comment, "Новая", ""
    ]);

    const totalParticipants = sheet.getLastRow() - 1;

    const result = sendToAI({
      type: "new_application",
      requestId, timestamp: timestamp.toISOString(),
      name, email, event, date, comment, totalParticipants
    });

    sendTelegramMessage(
      "✈️ АЭРОКОНТУР — НОВАЯ ЗАЯВКА\n\n" +
      (result.summary || "Заявка №" + requestId + " принята.")
    );

    return jsonResponse({
      success: true,
      requestId,
      message: "Заявка успешно принята"
    });

  } catch (error) {
    Logger.log(error.message);
    return jsonResponse({ success: false, message: error.message });
  }
}


function sendToAI(data) {
  const secret = PropertiesService.getScriptProperties()
    .getProperty("WEBHOOK_SECRET");

  if (!secret) throw new Error("Не найден WEBHOOK_SECRET");

  const response = UrlFetchApp.fetch(
    "https://aerokontur-ai-agent.pvvlasova2837.workers.dev",
    {
      method: "post",
      contentType: "application/json",
      headers: { "X-Webhook-Secret": secret },
      payload: JSON.stringify(data),
      muteHttpExceptions: true
    }
  );

  const status = response.getResponseCode();
  const body = response.getContentText();

  Logger.log("AI HTTP: " + status);
  Logger.log(body);

  if (status !== 200) {
    throw new Error("Ошибка AI-сервера: " + status);
  }

  const result = JSON.parse(body);
  if (!result.ok) throw new Error("AI-сервер отклонил событие");

  return result;
}


function handleStatusEdit(e) {
  if (!e || !e.range) return;

  const range = e.range;
  const sheet = range.getSheet();

  if (sheet.getName() !== "Заявки" ||
      range.getColumn() !== 8 ||
      range.getRow() < 2 ||
      range.getNumRows() !== 1 ||
      range.getNumColumns() !== 1) return;

  const row = range.getRow();
  const values = sheet.getRange(row, 1, 1, 9).getValues()[0];

  const [requestId, timestamp, name, email,
    event, date, comment, status, lastEmail] = values;

  if (!requestId || !status) return;

  const result = sendToAI({
    type: "status_changed",
    requestId,
    timestamp: new Date().toISOString(),
    name, email, event, date, comment,
    status: String(status),
    totalParticipants: sheet.getLastRow() - 1
  });

  sendTelegramMessage(
    "✈️ АЭРОКОНТУР — ИЗМЕНЕНИЕ СТАТУСА\n\n" +
    (result.summary || "Заявка №" + requestId +
      ": статус изменён на «" + status + "».")
  );

  if (["Подтверждена", "Отклонена"].includes(String(status)) &&
      String(lastEmail) !== String(status)) {

    if (!result.emailSubject || !result.emailBody) {
      throw new Error("ИИ не подготовил текст письма");
    }

    MailApp.sendEmail({
      to: String(email),
      subject: result.emailSubject,
      body: result.emailBody
    });

    sheet.getRange(row, 9).setValue(String(status));
  }
}


function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("АЭРОКОНТУР")
    .addItem("Удалить заявку по номеру", "deleteApplicationById")
    .addToUi();
}


function deleteApplicationById() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.prompt(
    "Удаление заявки",
    "Введите номер заявки:",
    ui.ButtonSet.OK_CANCEL
  );

  if (answer.getSelectedButton() !== ui.Button.OK) return;

  const requestId = Number(answer.getResponseText());
  if (!Number.isInteger(requestId) || requestId < 1) {
    ui.alert("Некорректный номер заявки");
    return;
  }

  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("Заявки");
  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    ui.alert("Заявок пока нет");
    return;
  }

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const index = ids.findIndex(row => Number(row[0]) === requestId);

  if (index === -1) {
    ui.alert("Заявка не найдена");
    return;
  }

  const row = index + 2;
  const values = sheet.getRange(row, 1, 1, 9).getValues()[0];

  const [id, timestamp, name, email,
    event, date, comment, status] = values;

  // Сначала отправляем событие ИИ, только потом удаляем строку.
  const result = sendToAI({
    type: "application_deleted",
    requestId: id,
    timestamp: new Date().toISOString(),
    name, email, event, date, comment, status
  });

  sendTelegramMessage(
    "✈️ АЭРОКОНТУР — ЗАЯВКА УДАЛЕНА\n\n" +
    (result.summary || "Удалена заявка №" + id)
  );

  sheet.deleteRow(row);
  ui.alert("Заявка №" + id + " удалена. ИИ уведомлён.");
}


function sendTelegramMessage(message) {
  const properties = PropertiesService.getScriptProperties();
  const token = properties.getProperty("TELEGRAM_BOT_TOKEN");
  const chatId = properties.getProperty("TELEGRAM_CHAT_ID");

  if (!token || !chatId) {
    throw new Error("Не настроены данные Telegram");
  }

  const response = UrlFetchApp.fetch(
    "https://api.telegram.org/bot" + token + "/sendMessage",
    {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ chat_id: chatId, text: message }),
      muteHttpExceptions: true
    }
  );

  const result = JSON.parse(response.getContentText());
  if (!result.ok) throw new Error("Ошибка Telegram: " + result.description);
}


function setupStatusTrigger() {
  const triggers = ScriptApp.getProjectTriggers();

  triggers.forEach(trigger => {
    if (trigger.getHandlerFunction() === "handleStatusEdit") {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger("handleStatusEdit")
    .forSpreadsheet(SpreadsheetApp.getActive())
    .onEdit()
    .create();
}


function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


function testTelegramMessage() {
  sendTelegramMessage("АЭРОКОНТУР: проверка связи!");
}
