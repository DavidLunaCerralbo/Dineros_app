from django.test import SimpleTestCase

from stocks.portfolio_breakdown import build


def row(id, name, kind, source, symbol, value, contributed, gain, price_ok=True):
    return {
        "id": id, "name": name, "kind": kind, "source": source, "symbol": symbol,
        "value": value, "contributed": contributed, "gain": gain, "price_ok": price_ok,
    }


def cls(kind, asset_class, sector_key="", industry_key="", industry="", split=None):
    return {
        "kind": kind, "asset_class": asset_class, "sector_key": sector_key,
        "industry_key": industry_key, "industry": industry, "split": split or {},
    }


ROWS = [
    row(1, "Iberdrola", "EQUITY", "YAHOO", "IBE.MC", 400.0, 300.0, 100.0),
    row(2, "Apple", "EQUITY", "YAHOO", "AAPL", 300.0, 200.0, 100.0),
    row(3, "ETF mundo", "FUND", "YAHOO", "WORLD", 200.0, 100.0, 100.0),
    row(4, "Bonos", "FUND", "YAHOO", "BONDS", 500.0, 400.0, 100.0),
    row(5, "Mi fondo", "FUND", "MANUAL", "", 100.0, 100.0, 0.0),
]
CLASSES = {
    "IBE.MC": cls("EQUITY", "EQUITY", "utilities", "utilities-regulated-electric", "Utilities - Regulated Electric",
                  {"utilities": 1.0}),
    "AAPL": cls("EQUITY", "EQUITY", "technology", "consumer-electronics", "Consumer Electronics",
                {"technology": 1.0}),
    "WORLD": cls("ETF", "EQUITY", split={"technology": 0.3}),
    "BONDS": cls("FUND", "FIXED"),
}


def by_name(nodes, name):
    return next(n for n in nodes if n["name"] == name)


class BreakdownTests(SimpleTestCase):
    def setUp(self):
        self.tree = build(ROWS, CLASSES)
        self.top = self.tree["nodes"]

    def test_first_level_order_with_unclassified_last(self):
        # Renta fija 500 > Renta variable 900? no: variable 400+300+200=900, fija 500, sin clasificar 100
        self.assertEqual([n["name"] for n in self.top], ["Renta variable", "Renta fija", "Sin clasificar"])

    def test_unclassified_is_last_even_if_largest(self):
        rows = [row(1, "A", "FUND", "MANUAL", "", 1000.0, 1.0, 1.0), ROWS[0]]
        top = build(rows, {"IBE.MC": CLASSES["IBE.MC"]})["nodes"]
        self.assertEqual([n["name"] for n in top], ["Renta variable", "Sin clasificar"])

    def test_fixed_income_funds_have_no_sector_nodes(self):
        fija = by_name(self.top, "Renta fija")
        fondos = by_name(fija["children"], "Fondos")
        self.assertEqual(fondos["children"], [])
        self.assertEqual([p["id"] for p in fondos["positions"]], [4])

    def test_etf_splits_value_contributed_and_gain(self):
        variable = by_name(self.top, "Renta variable")
        etfs = by_name(variable["children"], "ETFs")
        tech = by_name(etfs["children"], "Tecnología")
        otro = by_name(etfs["children"], "Otro")
        self.assertAlmostEqual(tech["value"], 60.0)
        self.assertAlmostEqual(tech["contributed"], 30.0)
        self.assertAlmostEqual(tech["gain"], 30.0)
        self.assertAlmostEqual(otro["value"], 140.0)
        self.assertAlmostEqual(otro["contributed"], 70.0)
        self.assertAlmostEqual(otro["gain"], 70.0)
        self.assertEqual(etfs["children"][-1]["name"], "Otro")
        self.assertAlmostEqual(tech["positions"][0]["share"], 0.3)
        self.assertAlmostEqual(tech["positions"][0]["value"], 60.0)

    def test_industry_only_under_stocks(self):
        variable = by_name(self.top, "Renta variable")
        acciones = by_name(variable["children"], "Acciones")
        utilities = by_name(acciones["children"], "Servicios públicos")
        self.assertEqual([n["name"] for n in utilities["children"]], ["Servicios públicos - Electricidad regulada"])
        self.assertEqual(utilities["children"][0]["level"], "industry")
        self.assertEqual(utilities["children"][0]["positions"][0]["id"], 1)
        etfs = by_name(variable["children"], "ETFs")
        for sector in etfs["children"]:
            self.assertEqual(sector["children"], [])

    def test_totals_and_weights(self):
        self.assertAlmostEqual(sum(n["value"] for n in self.top), self.tree["total"])
        self.assertAlmostEqual(self.tree["total"], 1500.0)
        self.assertAlmostEqual(sum(n["weight"] for n in self.top), 1.0)

    def test_unclassified_manual_goes_to_funds_without_sector_split(self):
        sin = by_name(self.top, "Sin clasificar")
        fondos = by_name(sin["children"], "Fondos")
        self.assertEqual(fondos["value"], 100.0)
        self.assertEqual(fondos["children"][0]["name"], "Otro")

    def test_none_gain_row_adds_no_gain_nor_base(self):
        rows = [
            row(1, "A", "EQUITY", "YAHOO", "AAPL", 100.0, 50.0, 25.0),
            row(2, "B", "EQUITY", "YAHOO", "AAPL", 100.0, 150.0, None),
        ]
        node = build(rows, {"AAPL": CLASSES["AAPL"]})["nodes"][0]
        self.assertAlmostEqual(node["gain"], 25.0)
        self.assertAlmostEqual(node["contributed"], 200.0)
        self.assertAlmostEqual(node["gain_pct"], 0.5)

    def test_row_without_price_is_left_out(self):
        rows = ROWS + [row(6, "Sin precio", "EQUITY", "YAHOO", "AAPL", None, 10.0, None, price_ok=False)]
        tree = build(rows, CLASSES)
        self.assertAlmostEqual(tree["total"], 1500.0)
        ids = [p["id"] for n in tree["nodes"] for t in n["children"] for p in t["positions"]]
        self.assertNotIn(6, ids)

    def test_manual_position_class_uses_position_key(self):
        classes = dict(CLASSES)
        classes["position:5"] = cls("", "FIXED")
        top = build(ROWS, classes)["nodes"]
        self.assertEqual([n["name"] for n in top], ["Renta variable", "Renta fija", "Sin clasificar"][:2])
        self.assertAlmostEqual(by_name(top, "Renta fija")["value"], 600.0)

    def test_reparto_de_fondo_que_suma_mas_de_uno_se_escala(self):
        rows = [row(1, "Fondo", "FUND", "YAHOO", "FND", 100.0, 100.0, 0.0)]
        classes = {"FND": cls("FUND", "EQUITY", split={"technology": 0.8, "healthcare": 0.4})}
        tree = build(rows, classes)
        sectors = [s for a in tree["nodes"] for t in a["children"] for s in t["children"]]
        self.assertAlmostEqual(sum(s["value"] for s in sectors), 100.0, delta=0.01)
        ordered = sorted((s["value"] for s in sectors), reverse=True)
        self.assertEqual(len(ordered), 2)
        self.assertAlmostEqual(ordered[0] / ordered[1], 2.0, places=6)

    def test_sector_en_español(self):
        variable = by_name(self.top, "Renta variable")
        acciones = by_name(variable["children"], "Acciones")
        self.assertEqual({n["name"] for n in acciones["children"]}, {"Servicios públicos", "Tecnología"})
        etfs = by_name(variable["children"], "ETFs")
        self.assertIn("Tecnología", {n["name"] for n in etfs["children"]})
