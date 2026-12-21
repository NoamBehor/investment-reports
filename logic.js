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

  /* ---------- stocks ---------- */
  // Holding (units): {id, symbol, name, quantity, buyPrice,
  //           buyCurrency:'USD'|'ILS', buyDate, manualPrice, manualCurrency}
  // Holding (amount, e.g. an S&P 500 fund bought for a shekel amount):
  //           {id, mode:'amount', symbol (tracking symbol, e.g. SPY), name,
  //            amountIls, buyDate (investment date), basePrice, baseCurrency,
  //            baseFx, baseDate, manualBasePrice, manualBaseCurrency,
  //            manualPrice, manualCurrency}
  //           value = amountIls * (current price in ILS / base price in ILS),
  //           where the base price is the tracking symbol's price on the
  //           investment date, converted with that date's USD/ILS rate — so
  //           currency exposure of an unhedged Israeli fund is included.
  // Quote:   {price, currency, changePct, marketTime, fetchedAt, name}
  // Israeli stocks trade in agorot: currency 'ILA', price/100 = shekels.
  function normalizeSymbol(s) {
    return String(s || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  function parseYahooQuote(json) {
    try {
      var result = json && json.chart && json.chart.result && json.chart.result[0];
      var meta = result && result.meta;
      if (!meta || !(Number(meta.regularMarketPrice) > 0)) return null;
      return {
        symbol: normalizeSymbol(meta.symbol),
        price: Number(meta.regularMarketPrice),
        currency: meta.currency || 'USD',
        changePct: meta.regularMarketChangePercent != null
          ? Number(meta.regularMarketChangePercent) : null,
        marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : null,
        name: meta.shortName || meta.longName || ''
      };
    } catch (e) { return null; }
  }

  // Yahoo symbol search: keep only equities / ETFs / indices.
  function parseYahooSearch(json) {
    var quotes = (json && Array.isArray(json.quotes)) ? json.quotes : [];
    var seen = {}, out = [];
    quotes.forEach(function (q) {
      if (!q || !q.symbol) return;
      if (['EQUITY', 'ETF', 'INDEX'].indexOf(q.quoteType) < 0) return;
      var symbol = normalizeSymbol(q.symbol);
      if (!symbol || seen[symbol]) return;
      seen[symbol] = true;
      out.push({
        symbol: symbol,
        name: q.shortname || q.longname || '',
        exchange: q.exchDisp || q.exchange || '',
        type: q.quoteType
      });
    });
    return out.slice(0, 8);
  }

  // Historical close nearest to a date (YYYY-MM-DD): the last trading day on
  // or before the date, or the first one after it when none exists before.
  function parseYahooHistory(json, dateStr) {
    try {
      var result = json && json.chart && json.chart.result && json.chart.result[0];
      if (!result || !Array.isArray(result.timestamp)) return null;
      var closes = result.indicators && result.indicators.quote &&
        result.indicators.quote[0] && result.indicators.quote[0].close;
      if (!Array.isArray(closes)) return null;
      var target = Date.parse(dateStr + 'T00:00:00Z');
      if (isNaN(target)) return null;
      var dayEnd = target + 24 * 3600 * 1000; // timestamps before end of that UTC day
      var before = null, after = null;
      result.timestamp.forEach(function (ts, i) {
        var close = Number(closes[i]);
        if (!(close > 0)) return;
        var ms = ts * 1000;
        if (ms < dayEnd) { if (!before || ms > before.ms) before = { ms: ms, price: close }; }
        else if (!after || ms < after.ms) after = { ms: ms, price: close };
      });
      var pick = before || after;
      if (!pick) return null;
      return {
        price: pick.price,
        currency: (result.meta && result.meta.currency) || 'USD',
        date: new Date(pick.ms).toISOString().slice(0, 10),
        timestamp: pick.ms
      };
    } catch (e) { return null; }
  }

  // Convert a price in its native currency to shekels. fx = USD/ILS rate.
  function priceToIls(price, currency, fx) {
    var p = Number(price);
    if (!(p >= 0)) return null;
    if (currency === 'ILA') return p / 100;
    if (currency === 'ILS') return p;
    if (currency === 'USD') return fx > 0 ? p * fx : null;
    return null;
  }

  // Effective quote for a holding: manual price (if set) wins over fetched.
  function effectiveQuote(holding, prices) {
    if (holding.manualPrice != null && Number(holding.manualPrice) > 0) {
      return {
        price: Number(holding.manualPrice),
        currency: holding.manualCurrency || holding.buyCurrency || 'ILS',
        changePct: null, marketTime: null, fetchedAt: null, manual: true
      };
    }
    var q = (prices || {})[normalizeSymbol(holding.symbol)];
    return q || null;
  }

  function holdingCalc(holding, prices, fx) {
    var quote = effectiveQuote(holding, prices);
    var priceIls = quote ? priceToIls(quote.price, quote.currency, fx) : null;
    var valueIls = null, costIls = null, baseIls = null;
    if (holding.mode === 'amount') {
      // Invested a shekel amount in a fund; track it via a tracking symbol.
      // Base price in ILS uses the investment-date FX rate, current price
      // uses today's rate, so the ratio includes currency movement.
      var amount = Number(holding.amountIls) || 0;
      costIls = amount > 0 ? amount : null;
      if (Number(holding.basePrice) > 0) {
        baseIls = priceToIls(holding.basePrice, holding.baseCurrency || 'USD',
          holding.baseFx != null ? Number(holding.baseFx) : fx);
      }
      if (priceIls != null && baseIls != null && baseIls > 0 && amount > 0) {
        valueIls = amount * (priceIls / baseIls);
      }
    } else {
      var qty = Number(holding.quantity) || 0;
      valueIls = priceIls != null ? qty * priceIls : null;
      var buyPriceIls = priceToIls(holding.buyPrice, holding.buyCurrency || 'ILS', fx);
      costIls = buyPriceIls != null ? qty * buyPriceIls : null;
    }
    var profitIls = (valueIls != null && costIls != null) ? valueIls - costIls : null;
    var dayChangeIls = null;
    if (valueIls != null && quote && quote.changePct != null && quote.changePct > -100) {
      dayChangeIls = valueIls - valueIls / (1 + quote.changePct / 100);
    }
    return {
      holding: holding, quote: quote, priceIls: priceIls,
      isAmount: holding.mode === 'amount', baseIls: baseIls,
      valueIls: valueIls, costIls: costIls, profitIls: profitIls,
      profitPct: (profitIls != null && costIls > 0) ? (profitIls / costIls) * 100 : null,
      dayChangeIls: dayChangeIls,
      dayChangePct: quote ? quote.changePct : null
    };
  }

  function portfolioCalc(holdings, prices, fx) {
    var rows = (holdings || []).map(function (h) { return holdingCalc(h, prices, fx); });
    rows.sort(function (a, b) { return (b.valueIls || 0) - (a.valueIls || 0); });
    var totalValue = 0, totalCost = 0, totalDay = 0, priced = 0, dayPriced = 0;
    rows.forEach(function (r) {
      if (r.valueIls != null) { totalValue += r.valueIls; priced++; }
      if (r.costIls != null && r.valueIls != null) totalCost += r.costIls;
      if (r.dayChangeIls != null) { totalDay += r.dayChangeIls; dayPriced++; }
    });
    var profit = priced ? totalValue - totalCost : null;
    return {
      rows: rows, totalValue: totalValue, totalCost: totalCost,
      profit: profit,
      profitPct: (profit != null && totalCost > 0) ? (profit / totalCost) * 100 : null,
      dayChange: dayPriced ? totalDay : null,
      dayChangePct: (dayPriced && totalValue - totalDay > 0)
        ? (totalDay / (totalValue - totalDay)) * 100 : null,
      pricedCount: priced, missingCount: rows.length - priced
    };
  }

  function serializeBackup(state) {
    return JSON.stringify({
      app: 'investment-reports', version: 2,
      exportedAt: new Date().toISOString(),
      places: state.places || [], reports: state.reports || [],
      stocks: state.stocks || [], stockPrices: state.stockPrices || {},
      fxUsdIls: state.fxUsdIls || null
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
    // Stocks: optional in backup (old backups have none — keep current ones).
    var stocks = (state.stocks || []).slice();
    var stockPrices = {};
    Object.keys(state.stockPrices || {}).forEach(function (k) { stockPrices[k] = state.stockPrices[k]; });
    var fxUsdIls = state.fxUsdIls || null;
    if (Array.isArray(backup.stocks)) {
      var nextStockId = stocks.reduce(function (m, s) { return Math.max(m, s.id || 0); }, 0) + 1;
      backup.stocks.forEach(function (bs) {
        var symbol = normalizeSymbol(bs.symbol);
        var isAmount = bs.mode === 'amount';
        if (!symbol) return;
        if (isAmount ? !(Number(bs.amountIls) > 0) : !(Number(bs.quantity) > 0)) return;
        var rec = {
          id: nextStockId, symbol: symbol, name: bs.name || '',
          mode: isAmount ? 'amount' : 'units',
          quantity: isAmount ? null : Number(bs.quantity),
          amountIls: isAmount ? Number(bs.amountIls) : null,
          buyPrice: isAmount ? null : (Number(bs.buyPrice) || 0),
          buyCurrency: bs.buyCurrency === 'USD' ? 'USD' : 'ILS',
          buyDate: bs.buyDate || '',
          basePrice: bs.basePrice != null ? Number(bs.basePrice) : null,
          baseCurrency: bs.baseCurrency || null,
          baseFx: bs.baseFx != null ? Number(bs.baseFx) : null,
          baseDate: bs.baseDate || '',
          manualBasePrice: bs.manualBasePrice != null ? Number(bs.manualBasePrice) : null,
          manualBaseCurrency: bs.manualBaseCurrency || null,
          manualPrice: bs.manualPrice != null ? Number(bs.manualPrice) : null,
          manualCurrency: bs.manualCurrency || null
        };
        var idx = -1;
        stocks.forEach(function (s, i) {
          if (normalizeSymbol(s.symbol) !== symbol) return;
          if ((s.buyDate || '') !== rec.buyDate) return;
          if (isAmount) {
            if (s.mode === 'amount' && Number(s.amountIls) === rec.amountIls) idx = i;
          } else if (s.mode !== 'amount' &&
              Number(s.quantity) === rec.quantity &&
              Number(s.buyPrice) === rec.buyPrice) idx = i;
        });
        if (idx >= 0) { rec.id = stocks[idx].id; stocks[idx] = rec; }
        else { stocks.push(rec); nextStockId++; }
      });
      if (backup.stockPrices && typeof backup.stockPrices === 'object') {
        Object.keys(backup.stockPrices).forEach(function (k) {
          if (!stockPrices[k]) stockPrices[k] = backup.stockPrices[k];
        });
      }
      if (!fxUsdIls && backup.fxUsdIls) fxUsdIls = backup.fxUsdIls;
    }
    return {
      places: places, reports: reports, stocks: stocks,
      stockPrices: stockPrices, fxUsdIls: fxUsdIls
    };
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

    var fx = state.fxUsdIls && state.fxUsdIls.rate ? Number(state.fxUsdIls.rate) : null;
    var stockRows = [row(['סימול', 'שם', 'סוג אחזקה', 'כמות יחידות', 'סכום שהושקע (₪)', 'מחיר קנייה / בסיס', 'מטבע', 'תאריך קנייה / השקעה', 'מחיר נוכחי (₪)', 'שווי (₪)', 'עלות (₪)', 'רווח (₪)', 'רווח (%)'].map(function (h) { return cell(h); }))];
    (state.stocks || []).forEach(function (s) {
      var c = holdingCalc(s, state.stockPrices || {}, fx);
      var isAmount = s.mode === 'amount';
      function numOrBlank(v, round) {
        return v != null ? cell(round ? Math.round(v) : Math.round(v * 100) / 100, 'Number') : cell('');
      }
      stockRows.push(row([
        cell(s.symbol), cell(s.name || ''),
        cell(isAmount ? 'לפי סכום (מעקב)' : 'לפי כמות'),
        isAmount ? cell('') : cell(Number(s.quantity) || 0, 'Number'),
        isAmount ? cell(Number(s.amountIls) || 0, 'Number') : cell(''),
        cell(isAmount ? (Number(s.basePrice) || 0) : (Number(s.buyPrice) || 0), 'Number'),
        cell(isAmount
          ? (s.baseCurrency === 'USD' ? "$" : s.baseCurrency === 'ILA' ? 'אגורות' : '₪')
          : (s.buyCurrency === 'USD' ? "$" : '₪')),
        cell(s.buyDate || ''), numOrBlank(c.priceIls), numOrBlank(c.valueIls, true),
        numOrBlank(c.costIls, true), numOrBlank(c.profitIls, true), numOrBlank(c.profitPct)
      ]));
    });

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      sheet('דוחות', reportRows) +
      sheet('סיכום לפי רבעון', quarterRows) +
      sheet('סיכום שנתי', annualRows) +
      sheet('בתי השקעה', placeRows) +
      sheet('מניות', stockRows) +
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
    buildExcelXml: buildExcelXml,
    normalizeSymbol: normalizeSymbol, parseYahooQuote: parseYahooQuote,
    parseYahooSearch: parseYahooSearch, parseYahooHistory: parseYahooHistory,
    priceToIls: priceToIls, effectiveQuote: effectiveQuote,
    holdingCalc: holdingCalc, portfolioCalc: portfolioCalc
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
  root.Logic = Logic;
})(typeof window !== 'undefined' ? window : globalThis);
