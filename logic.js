// Pure calculation logic for Investment Reports. No DOM, no storage.
// Works in the WebView (window.Logic) and in Node tests (module.exports).
(function (root) {
  'use strict';

  function periodKey(year, quarter) { return year * 4 + (quarter - 1); }
  function keyToPeriod(key) { return { year: Math.floor(key / 4), quarter: (key % 4) + 1 }; }
  function periodLabel(year, quarter) { return 'Q' + quarter + ' ' + year; }

  function validateYear(year) {
    var y = Number(year);
    return Number.isInteger(y) && y >= 2000 && y <= 2100;
  }
  function validateQuarter(q) {
    var n = Number(q);
    return Number.isInteger(n) && n >= 1 && n <= 4;
  }

  function yearsFromReports(reports) {
    var seen = {};
    (reports || []).forEach(function (r) { seen[r.year] = true; });
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; });
  }

  function quartersFromReports(reports) {
    var seen = {};
    (reports || []).forEach(function (r) { seen[periodKey(r.year, r.quarter)] = true; });
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; })
      .map(keyToPeriod);
  }

  function latestPeriod(reports) {
    if (!reports || !reports.length) return null;
    var max = -Infinity;
    reports.forEach(function (r) { max = Math.max(max, periodKey(r.year, r.quarter)); });
    return keyToPeriod(max);
  }

  // Map placeId -> report for exactly this quarter.
  function reportsAt(reports, year, quarter) {
    var map = {};
    (reports || []).forEach(function (r) {
      if (r.year === year && r.quarter === quarter) map[r.placeId] = r;
    });
    return map;
  }

  function totalAt(reports, year, quarter) {
    var map = reportsAt(reports, year, quarter), sum = 0;
    Object.keys(map).forEach(function (id) { sum += Number(map[id].amount) || 0; });
    return sum;
  }

  function netDeposits(report) {
    return (Number(report.deposits) || 0) - (Number(report.withdrawals) || 0);
  }

  // Modified Dietz return assuming cash flows happen mid-period.
  function modifiedDietz(startValue, endValue, netFlow) {
    var profit = endValue - startValue - netFlow;
    var denom = startValue + 0.5 * netFlow;
    var pct = denom > 0 ? (profit / denom) * 100 : null;
    return { profit: profit, pct: pct };
  }

  // Compare a period against an earlier period (prev quarter or same quarter last year).
  // Profit/return are computed only over places present in BOTH periods, so a
  // first report from a new place is shown as new money, never as profit.
  function comparePeriods(reports, places, cur, prev) {
    var curMap = reportsAt(reports, cur.year, cur.quarter);
    var prevMap = reportsAt(reports, prev.year, prev.quarter);
    var curKey = periodKey(cur.year, cur.quarter);
    var prevKey = periodKey(prev.year, prev.quarter);
    var rows = [], newMoney = 0, startCommon = 0, endCommon = 0, flowCommon = 0;

    (places || []).forEach(function (place) {
      var c = curMap[place.id], p = prevMap[place.id];
      if (!c && !p) return;
      // Cash flows between prevKey (exclusive) and curKey (inclusive).
      var flow = 0;
      (reports || []).forEach(function (r) {
        var k = periodKey(r.year, r.quarter);
        if (r.placeId === place.id && k > prevKey && k <= curKey) flow += netDeposits(r);
      });
      if (c && p) {
        var d = modifiedDietz(Number(p.amount) || 0, Number(c.amount) || 0, flow);
        startCommon += Number(p.amount) || 0;
        endCommon += Number(c.amount) || 0;
        flowCommon += flow;
        rows.push({
          placeId: place.id, name: place.name, status: 'both',
          start: Number(p.amount) || 0, end: Number(c.amount) || 0,
          change: (Number(c.amount) || 0) - (Number(p.amount) || 0),
          netDeposits: flow, profit: d.profit, pct: d.pct
        });
      } else if (c && !p) {
        newMoney += Number(c.amount) || 0;
        rows.push({
          placeId: place.id, name: place.name, status: 'new',
          start: 0, end: Number(c.amount) || 0,
          change: Number(c.amount) || 0, netDeposits: flow,
          profit: null, pct: null
        });
      } else if (!c && p) {
        rows.push({
          placeId: place.id, name: place.name, status: 'missing',
          start: Number(p.amount) || 0, end: 0,
          change: -(Number(p.amount) || 0), netDeposits: flow,
          profit: null, pct: null
        });
      }
    });

    var totalCur = totalAt(reports, cur.year, cur.quarter);
    var totalPrev = totalAt(reports, prev.year, prev.quarter);
    var dAll = modifiedDietz(startCommon, endCommon, flowCommon);
    return {
      cur: cur, prev: prev,
      totalCur: totalCur, totalPrev: totalPrev,
      totalChange: totalCur - totalPrev,
      totalChangePct: totalPrev > 0 ? ((totalCur - totalPrev) / totalPrev) * 100 : null,
      netDeposits: flowCommon, profit: dAll.profit, pct: dAll.pct,
      newMoney: newMoney, hasCommon: startCommon > 0 || endCommon > 0,
      rows: rows
    };
  }

  function prevQuarter(period) { return keyToPeriod(periodKey(period.year, period.quarter) - 1); }
  function sameQuarterLastYear(period) { return { year: period.year - 1, quarter: period.quarter }; }

  // Total money the user put in for one place: original investment (before the
  // reports in the system) + net deposits from reports up to a period.
  // Returns null when the original amount is unknown and there are no flows.
  function investedForPlace(place, reports, upToPeriod) {
    var upToKey = upToPeriod ? periodKey(upToPeriod.year, upToPeriod.quarter) : Infinity;
    var flows = 0, hasFlow = false;
    (reports || []).forEach(function (r) {
      if (r.placeId === place.id && periodKey(r.year, r.quarter) <= upToKey) {
        flows += netDeposits(r);
        if (netDeposits(r) !== 0) hasFlow = true;
      }
    });
    var initial = (place.initialInvested === null || place.initialInvested === undefined)
      ? null : Number(place.initialInvested);
    if (initial === null && !hasFlow) return null;
    return (initial || 0) + flows;
  }

  function overallProfit(place, reports, period) {
    var invested = investedForPlace(place, reports, period);
    var map = reportsAt(reports, period.year, period.quarter);
    var report = map[place.id];
    if (invested === null || !report) return null;
    var value = Number(report.amount) || 0;
    var profit = value - invested;
    return {
      invested: invested, value: value, profit: profit,
      pct: invested > 0 ? (profit / invested) * 100 : null
    };
  }

  // Annual summary per year that has data.
  function annualSummaries(reports, places) {
    var years = yearsFromReports(reports).slice().sort(function (a, b) { return a - b; });
    return years.map(function (year) {
      // Last quarter with data in this year, and last quarter of previous year.
      var inYear = (reports || []).filter(function (r) { return r.year === year; });
      var lastQ = Math.max.apply(null, inYear.map(function (r) { return r.quarter; }));
      var cur = { year: year, quarter: lastQ };
      var prevYearReports = (reports || []).filter(function (r) { return r.year === year - 1; });
      var prev = null;
      if (prevYearReports.length) {
        prev = { year: year - 1, quarter: Math.max.apply(null, prevYearReports.map(function (r) { return r.quarter; })) };
      }
      var netFlowYear = 0;
      inYear.forEach(function (r) { netFlowYear += netDeposits(r); });
      var cmp = prev ? comparePeriods(reports, places, cur, prev) : null;
      return {
        year: year, lastQuarter: lastQ,
        endTotal: totalAt(reports, year, lastQ),
        netDeposits: netFlowYear,
        profit: cmp ? cmp.profit : null,
        pct: cmp ? cmp.pct : null,
        newMoney: cmp ? cmp.newMoney : null
      };
    }).sort(function (a, b) { return b.year - a.year; });
  }

  // Chart series: one entry per quarter that has data, oldest first.
  // newMoney = amounts of places reporting for the first time that quarter
  //            + positive net deposits that quarter.
  function chartSeries(reports) {
    var periods = quartersFromReports(reports).slice().reverse();
    var seenPlaces = {};
    return periods.map(function (period) {
      var map = reportsAt(reports, period.year, period.quarter);
      var total = 0, newMoney = 0;
      Object.keys(map).forEach(function (id) {
        var r = map[id];
        total += Number(r.amount) || 0;
        if (!seenPlaces[id]) { newMoney += Number(r.amount) || 0; seenPlaces[id] = true; }
        else if (netDeposits(r) > 0) newMoney += netDeposits(r);
      });
      return { year: period.year, quarter: period.quarter, total: total, newMoney: Math.min(newMoney, total) };
    });
  }

  function serializeBackup(state) {
    return JSON.stringify({
      app: 'investment-reports', version: 1,
      exportedAt: new Date().toISOString(),
      places: state.places || [], reports: state.reports || []
    }, null, 2);
  }

  // Merge a parsed backup into current state. Places matched by name;
  // a report for the same place+year+quarter replaces the existing one.
  function mergeBackup(state, backup) {
    if (!backup || !Array.isArray(backup.places) || !Array.isArray(backup.reports)) {
      throw new Error('קובץ גיבוי לא תקין');
    }
    var places = (state.places || []).slice();
    var reports = (state.reports || []).slice();
    var idMap = {};
    var nextPlaceId = places.reduce(function (m, p) { return Math.max(m, p.id || 0); }, 0) + 1;
    backup.places.forEach(function (bp) {
      var existing = places.filter(function (p) { return p.name === bp.name; })[0];
      if (existing) {
        idMap[bp.id] = existing.id;
        if (existing.initialInvested == null && bp.initialInvested != null) {
          existing.initialInvested = bp.initialInvested;
        }
      } else {
        var np = { id: nextPlaceId++, name: bp.name, initialInvested: bp.initialInvested != null ? bp.initialInvested : null };
        places.push(np);
        idMap[bp.id] = np.id;
      }
    });
    var nextReportId = reports.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
    backup.reports.forEach(function (br) {
      var placeId = idMap[br.placeId];
      if (!placeId || !validateYear(br.year) || !validateQuarter(br.quarter)) return;
      var idx = -1;
      reports.forEach(function (r, i) {
        if (r.placeId === placeId && r.year === br.year && r.quarter === br.quarter) idx = i;
      });
      var rec = {
        id: idx >= 0 ? reports[idx].id : nextReportId++,
        placeId: placeId, year: br.year, quarter: br.quarter,
        amount: Number(br.amount) || 0,
        deposits: Number(br.deposits) || 0,
        withdrawals: Number(br.withdrawals) || 0,
        feePct: br.feePct != null ? Number(br.feePct) : null,
        note: br.note || '',
        file: br.file || null
      };
      if (idx >= 0) reports[idx] = rec; else reports.push(rec);
    });
    return { places: places, reports: reports };
  }

  function xmlEscape(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // SpreadsheetML (.xls) with three worksheets; opens in Excel / LibreOffice.
  function buildExcelXml(state) {
    var places = state.places || [], reports = (state.reports || []).slice();
    var placeName = {};
    places.forEach(function (p) { placeName[p.id] = p.name; });
    reports.sort(function (a, b) {
      return periodKey(a.year, a.quarter) - periodKey(b.year, b.quarter) ||
        String(placeName[a.placeId]).localeCompare(String(placeName[b.placeId]), 'he');
    });

    function cell(v, type) {
      if (v === null || v === undefined || v === '') return '<Cell><Data ss:Type="String"></Data></Cell>';
      return '<Cell><Data ss:Type="' + (type || 'String') + '">' + xmlEscape(v) + '</Data></Cell>';
    }
    function row(cells) { return '<Row>' + cells.join('') + '</Row>'; }
    function sheet(name, rows) {
      return '<Worksheet ss:Name="' + xmlEscape(name) + '"><Table>' + rows.join('') + '</Table></Worksheet>';
    }

    var reportRows = [row(['בית השקעה', 'שנה', 'רבעון', 'שווי סוף רבעון (₪)', 'הפקדות (₪)', 'משיכות (₪)', 'הפקדות נטו (₪)', 'דמי ניהול (%)', 'הערות'].map(function (h) { return cell(h); }))];
    reports.forEach(function (r) {
      reportRows.push(row([
        cell(placeName[r.placeId] || ''), cell(r.year, 'Number'), cell(r.quarter, 'Number'),
        cell(Number(r.amount) || 0, 'Number'), cell(Number(r.deposits) || 0, 'Number'),
        cell(Number(r.withdrawals) || 0, 'Number'), cell(netDeposits(r), 'Number'),
        cell(r.feePct != null ? Number(r.feePct) : '', r.feePct != null ? 'Number' : 'String'),
        cell(r.note || '')
      ]));
    });

    var quarterRows = [row(['שנה', 'רבעון', 'סך התיק (₪)'].map(function (h) { return cell(h); }))];
    quartersFromReports(reports).slice().reverse().forEach(function (p) {
      quarterRows.push(row([cell(p.year, 'Number'), cell(p.quarter, 'Number'), cell(totalAt(reports, p.year, p.quarter), 'Number')]));
    });

    var annualRows = [row(['שנה', 'שווי סוף שנה (₪)', 'הפקדות נטו (₪)', 'רווח (₪)', 'תשואה (%)'].map(function (h) { return cell(h); }))];
    annualSummaries(reports, places).slice().reverse().forEach(function (a) {
      annualRows.push(row([
        cell(a.year, 'Number'), cell(a.endTotal, 'Number'), cell(a.netDeposits, 'Number'),
        cell(a.profit != null ? Math.round(a.profit) : '', a.profit != null ? 'Number' : 'String'),
        cell(a.pct != null ? Math.round(a.pct * 10) / 10 : '', a.pct != null ? 'Number' : 'String')
      ]));
    });

    var placeRows = [row(['בית השקעה', 'סך השקעה מקורית (₪)'].map(function (h) { return cell(h); }))];
    places.forEach(function (p) {
      placeRows.push(row([cell(p.name), cell(p.initialInvested != null ? Number(p.initialInvested) : '', p.initialInvested != null ? 'Number' : 'String')]));
    });

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      sheet('דוחות', reportRows) +
      sheet('סיכום לפי רבעון', quarterRows) +
      sheet('סיכום שנתי', annualRows) +
      sheet('בתי השקעה', placeRows) +
      '</Workbook>';
  }

  var Logic = {
    periodKey: periodKey, keyToPeriod: keyToPeriod, periodLabel: periodLabel,
    validateYear: validateYear, validateQuarter: validateQuarter,
    yearsFromReports: yearsFromReports, quartersFromReports: quartersFromReports,
    latestPeriod: latestPeriod, reportsAt: reportsAt, totalAt: totalAt,
    netDeposits: netDeposits, modifiedDietz: modifiedDietz,
    comparePeriods: comparePeriods, prevQuarter: prevQuarter,
    sameQuarterLastYear: sameQuarterLastYear,
    investedForPlace: investedForPlace, overallProfit: overallProfit,
    annualSummaries: annualSummaries, chartSeries: chartSeries,
    serializeBackup: serializeBackup, mergeBackup: mergeBackup,
    buildExcelXml: buildExcelXml
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
  root.Logic = Logic;
})(typeof window !== 'undefined' ? window : globalThis);
