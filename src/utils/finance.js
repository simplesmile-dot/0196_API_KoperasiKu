function addMonthsIso(isoDateStr, monthsToAdd) {
  const [y, m, d] = isoDateStr.split('-').map(Number);
  const targetMonthIndex = (m - 1) + monthsToAdd;
  const year = y + Math.floor(targetMonthIndex / 12);
  const monthIndex = ((targetMonthIndex % 12) + 12) % 12;
  const maxDayInTargetMonth = new Date(year, monthIndex + 1, 0).getDate();
  const day = Math.min(d, maxDayInTargetMonth);
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function buildFlatInstallmentSchedule(jumlahPinjaman, tenorBulan, bungaPersenPerBulan, startDateIso) {
  const pokok = Number(jumlahPinjaman);
  const tenor = Number(tenorBulan);
  const bungaPct = Number(bungaPersenPerBulan);

  const pokokBulat = Math.round(pokok / tenor);
  const bungaBulat = Math.round(pokok * (bungaPct / 100));
  const totalBunga = Math.round(pokok * (bungaPct / 100) * tenor);
  const totalTagihan = Math.round(pokok + totalBunga);

  let accPokok = 0;
  let accBunga = 0;
  const jadwal = [];

  for (let i = 1; i <= tenor; i++) {
    const jatuhTempo = addMonthsIso(startDateIso, i);
    if (i < tenor) {
      accPokok += pokokBulat;
      accBunga += bungaBulat;
      jadwal.push({
        angsuran_ke: i,
        jatuh_tempo: jatuhTempo,
        jumlah_pokok: pokokBulat,
        jumlah_bunga: bungaBulat,
        total_tagihan: pokokBulat + bungaBulat,
      });
    } else {
      const sisaPokok = Math.max(0, Math.round(pokok - accPokok));
      const sisaBunga = Math.max(0, Math.round(totalBunga - accBunga));
      jadwal.push({
        angsuran_ke: i,
        jatuh_tempo: jatuhTempo,
        jumlah_pokok: sisaPokok,
        jumlah_bunga: sisaBunga,
        total_tagihan: sisaPokok + sisaBunga,
      });
    }
  }

  return {
    total_bunga: totalBunga,
    total_tagihan: totalTagihan,
    jadwal,
  };
}

module.exports = { addMonthsIso, buildFlatInstallmentSchedule };