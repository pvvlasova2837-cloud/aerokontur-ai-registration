
const WORKER_URL = "https://aerokontur-ai-agent.pvvlasova2837.workers.dev";

const HEADERS = [
  "Номер заявки",
  "Дата отправки",
  "Имя",
  "Email",
  "Мероприятие",
  "Дата мероприятия",
  "Комментарий"
];

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    // Проверка данных
    const name = String(data.name || "").trim();
    const email = String(data.email || "").trim();
    const eventName = String(data.event || "").trim();
    const eventDate = String(data.date || "").trim();
    const comment = String(data.comment || "").trim();

    if (!name || name.length > 100) {
      throw new Error("Некорректное имя");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
      throw new Error("Некорректный email");
    }

    if (!eventName || eventName.length > 150) {
      throw new Error("Не выбрано мероприятие");
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      throw new Error("Некорректная дата");
    }

    if (comment.length > 1000) {
      throw new Error("Комментарий слишком длинный");
    }

    // Получение таблицы
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName("Заявки");

    if (!sheet) {
      throw new Error('Лист "Заявки" не найден');
    }

    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
    }

    // Сохранение заявки
    const requestId = Math.max(1, sheet.getLastRow());
    const timestamp = new Date();

    sheet.appendRow([
      requestId,
      timestamp,
      name,
      email,
      eventName,
      eventDate,
      comment
    ]);

    const totalParticipants = sheet.getLastRow() - 1;

    // Получение секретных настроек
    const properties = PropertiesService.getScriptProperties();
    const webhookSecret = properties.getProperty("WEBHOOK_SECRET");
    const botToken = properties.getProperty("TELEGRAM_BOT_TOKEN");
    const chatId = properties.getProperty("TELEGRAM_CHAT_ID");

    if (!webhookSecret || !botToken || !chatId) {
      throw new Error("Не настроены секретные параметры");
    }

    // Передача заявки ИИ-агенту
    const payload = {
      requestId: requestId,
      timestamp: timestamp.toISOString(),
      name: name,
      email: email,
      event: eventName,
      date: eventDate,
      comment: comment,
      totalParticipants: totalParticipants
    };

    const workerResponse = UrlFetchApp.fetch(WORKER_URL, {
      method: "post",
      contentType: "application/json",
      headers: {
        "X-Webhook-Secret": webhookSecret
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    const workerResult = JSON.parse(workerResponse.getContentText());

    let message;

    if (workerResponse.getResponseCode() === 200 && workerResult.ok) {
      message =
        "✈️ АЭРОКОНТУР — НОВАЯ ЗАЯВКА\n\n" +
        workerResult.summary +
        "\n\nОбщее количество участников: " + totalParticipants;
    } else {
      message =
        "✈️ АЭРОКОНТУР — НОВАЯ ЗАЯВКА\n\n" +
        "Заявка №" + requestId + " сохранена.\n" +
        "Имя: " + name + "\n" +
        "ИИ временно недоступен.\n\n" +
        "Общее количество участников: " + totalParticipants;
    }

    // Отправка уведомления в Telegram
    const telegramResponse = UrlFetchApp.fetch(
      "https://api.telegram.org/bot" + botToken + "/sendMessage",
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          chat_id: chatId,
          text: message
        }),
        muteHttpExceptions: true
      }
    );

    if (telegramResponse.getResponseCode() !== 200) {
      console.error("Ошибка Telegram: " + telegramResponse.getContentText());
    }

    return jsonResponse({
      ok: true,
      requestId: requestId
    });

  } catch (error) {
    console.error(error);

    return jsonResponse({
      ok: false,
      error: "Не удалось обработать заявку"
    });
  }
}

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
