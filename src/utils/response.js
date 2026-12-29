function ok(res, message, data = null, status = 200) {
  return res.status(status).json({
    success: true,
    message,
    data,
  });
}

function fail(res, message, status = 400, data = null) {
  return res.status(status).json({
    success: false,
    message,
    data,
  });
}

function todayJakarta() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

module.exports = { ok, fail, todayJakarta };