"""Nombres en español de sectores e industrias de Yahoo (sin Django).

Las claves siguen siendo las de Yahoo (en inglés); solo cambia el nombre que se enseña. Lo que la tabla no
conoce sale con el nombre inglés de Yahoo.
"""

import re
from typing import Literal

SECTOR_ES: dict[str, str] = {
    "technology": "Tecnología",
    "healthcare": "Salud",
    "financial-services": "Servicios financieros",
    "energy": "Energía",
    "industrials": "Industriales",
    "utilities": "Servicios públicos",
    "real-estate": "Inmobiliario",
    "basic-materials": "Materiales básicos",
    "communication-services": "Servicios de comunicación",
    "consumer-cyclical": "Consumo cíclico",
    "consumer-defensive": "Consumo defensivo",
}

# Nombre inglés de Yahoo -> español; la clave de la tabla sale de `slug` (la misma que da Yahoo)
_INDUSTRIES = (
    # Materiales básicos
    ("Agricultural Inputs", "Insumos agrícolas"),
    ("Aluminum", "Aluminio"),
    ("Building Materials", "Materiales de construcción"),
    ("Chemicals", "Químicas"),
    ("Coking Coal", "Carbón de coque"),
    ("Copper", "Cobre"),
    ("Gold", "Oro"),
    ("Lumber & Wood Production", "Madera y derivados"),
    ("Other Industrial Metals & Mining", "Otros metales industriales y minería"),
    ("Other Precious Metals & Mining", "Otros metales preciosos y minería"),
    ("Paper & Paper Products", "Papel y derivados"),
    ("Silver", "Plata"),
    ("Specialty Chemicals", "Químicas especializadas"),
    ("Steel", "Acero"),
    # Servicios de comunicación
    ("Advertising Agencies", "Agencias de publicidad"),
    ("Broadcasting", "Radiodifusión"),
    ("Electronic Gaming & Multimedia", "Videojuegos y multimedia"),
    ("Entertainment", "Entretenimiento"),
    ("Internet Content & Information", "Contenido e información en internet"),
    ("Publishing", "Editoriales"),
    ("Telecom Services", "Telecomunicaciones"),
    # Consumo cíclico
    ("Apparel Manufacturing", "Confección de ropa"),
    ("Apparel Retail", "Comercio de ropa"),
    ("Auto & Truck Dealerships", "Concesionarios de vehículos"),
    ("Auto Manufacturers", "Fabricantes de automóviles"),
    ("Auto Parts", "Componentes de automoción"),
    ("Footwear & Accessories", "Calzado y accesorios"),
    ("Furnishings, Fixtures & Appliances", "Muebles, accesorios y electrodomésticos"),
    ("Gambling", "Juego"),
    ("Home Improvement Retail", "Comercio de bricolaje"),
    ("Internet Retail", "Comercio electrónico"),
    ("Leisure", "Ocio"),
    ("Lodging", "Alojamiento"),
    ("Luxury Goods", "Artículos de lujo"),
    ("Packaging & Containers", "Envases y embalajes"),
    ("Personal Services", "Servicios personales"),
    ("Recreational Vehicles", "Vehículos de recreo"),
    ("Residential Construction", "Construcción residencial"),
    ("Resorts & Casinos", "Resorts y casinos"),
    ("Restaurants", "Restaurantes"),
    ("Specialty Retail", "Comercio especializado"),
    ("Textile Manufacturing", "Textil"),
    ("Travel Services", "Servicios de viajes"),
    # Consumo defensivo
    ("Beverages - Brewers", "Bebidas - Cerveceras"),
    ("Beverages - Non-Alcoholic", "Bebidas - Sin alcohol"),
    ("Beverages - Wineries & Distilleries", "Bebidas - Bodegas y destilerías"),
    ("Confectioners", "Confitería"),
    ("Discount Stores", "Tiendas de descuento"),
    ("Education & Training Services", "Educación y formación"),
    ("Farm Products", "Productos agrícolas"),
    ("Food Distribution", "Distribución de alimentos"),
    ("Grocery Stores", "Supermercados"),
    ("Household & Personal Products", "Productos del hogar y de cuidado personal"),
    ("Packaged Foods", "Alimentos envasados"),
    ("Tobacco", "Tabaco"),
    # Energía
    ("Oil & Gas Drilling", "Petróleo y gas - Perforación"),
    ("Oil & Gas E&P", "Petróleo y gas - Exploración y producción"),
    ("Oil & Gas Equipment & Services", "Petróleo y gas - Equipos y servicios"),
    ("Oil & Gas Integrated", "Petróleo y gas - Integradas"),
    ("Oil & Gas Midstream", "Petróleo y gas - Transporte y almacenamiento"),
    ("Oil & Gas Refining & Marketing", "Petróleo y gas - Refino y distribución"),
    ("Thermal Coal", "Carbón térmico"),
    ("Uranium", "Uranio"),
    # Servicios financieros
    ("Asset Management", "Gestión de activos"),
    ("Banks - Diversified", "Bancos - Diversificados"),
    ("Banks - Regional", "Bancos - Regionales"),
    ("Capital Markets", "Mercados de capitales"),
    ("Credit Services", "Servicios de crédito"),
    ("Financial Conglomerates", "Conglomerados financieros"),
    ("Financial Data & Stock Exchanges", "Datos financieros y bolsas"),
    ("Insurance Brokers", "Corredurías de seguros"),
    ("Insurance - Diversified", "Seguros - Diversificados"),
    ("Insurance - Life", "Seguros - Vida"),
    ("Insurance - Property & Casualty", "Seguros - Patrimoniales y de accidentes"),
    ("Insurance - Reinsurance", "Seguros - Reaseguros"),
    ("Insurance - Specialty", "Seguros - Especializados"),
    ("Mortgage Finance", "Financiación hipotecaria"),
    ("Shell Companies", "Sociedades vehículo"),
    # Salud
    ("Biotechnology", "Biotecnología"),
    ("Diagnostics & Research", "Diagnóstico e investigación"),
    ("Drug Manufacturers - General", "Farmacéuticas - Generales"),
    ("Drug Manufacturers - Specialty & Generic", "Farmacéuticas - Especializadas y genéricos"),
    ("Health Information Services", "Servicios de información sanitaria"),
    ("Healthcare Plans", "Seguros de salud"),
    ("Medical Care Facilities", "Centros sanitarios"),
    ("Medical Devices", "Productos sanitarios"),
    ("Medical Distribution", "Distribución sanitaria"),
    ("Medical Instruments & Supplies", "Instrumental y suministros médicos"),
    ("Pharmaceutical Retailers", "Farmacias"),
    # Industriales
    ("Aerospace & Defense", "Aeroespacial y defensa"),
    ("Airlines", "Aerolíneas"),
    ("Airports & Air Services", "Aeropuertos y servicios aéreos"),
    ("Building Products & Equipment", "Productos y equipos para la construcción"),
    ("Business Equipment & Supplies", "Equipos y suministros de oficina"),
    ("Conglomerates", "Conglomerados"),
    ("Consulting Services", "Consultoría"),
    ("Electrical Equipment & Parts", "Equipos y componentes eléctricos"),
    ("Engineering & Construction", "Ingeniería y construcción"),
    ("Farm & Heavy Construction Machinery", "Maquinaria agrícola y de obras"),
    ("Industrial Distribution", "Distribución industrial"),
    ("Infrastructure Operations", "Gestión de infraestructuras"),
    ("Integrated Freight & Logistics", "Transporte y logística integrados"),
    ("Marine Shipping", "Transporte marítimo"),
    ("Metal Fabrication", "Transformados metálicos"),
    ("Pollution & Treatment Controls", "Control de contaminación y tratamiento"),
    ("Railroads", "Ferrocarriles"),
    ("Rental & Leasing Services", "Alquiler y leasing"),
    ("Security & Protection Services", "Seguridad y protección"),
    ("Specialty Business Services", "Servicios empresariales especializados"),
    ("Specialty Industrial Machinery", "Maquinaria industrial especializada"),
    ("Staffing & Employment Services", "Empleo y trabajo temporal"),
    ("Tools & Accessories", "Herramientas y accesorios"),
    ("Trucking", "Transporte por carretera"),
    ("Waste Management", "Gestión de residuos"),
    # Inmobiliario
    ("Real Estate - Development", "Inmobiliario - Promoción"),
    ("Real Estate - Diversified", "Inmobiliario - Diversificado"),
    ("Real Estate Services", "Servicios inmobiliarios"),
    ("REIT - Diversified", "Socimis - Diversificadas"),
    ("REIT - Healthcare Facilities", "Socimis - Centros sanitarios"),
    ("REIT - Hotel & Motel", "Socimis - Hoteles"),
    ("REIT - Industrial", "Socimis - Industriales"),
    ("REIT - Mortgage", "Socimis - Hipotecarias"),
    ("REIT - Office", "Socimis - Oficinas"),
    ("REIT - Residential", "Socimis - Residenciales"),
    ("REIT - Retail", "Socimis - Comercio"),
    ("REIT - Specialty", "Socimis - Especializadas"),
    # Tecnología
    ("Communication Equipment", "Equipos de comunicaciones"),
    ("Computer Hardware", "Equipos informáticos"),
    ("Consumer Electronics", "Electrónica de consumo"),
    ("Electronic Components", "Componentes electrónicos"),
    ("Electronics & Computer Distribution", "Distribución de electrónica e informática"),
    ("Information Technology Services", "Servicios de tecnologías de la información"),
    ("Scientific & Technical Instruments", "Instrumentos científicos y técnicos"),
    ("Semiconductor Equipment & Materials", "Equipos y materiales para semiconductores"),
    ("Semiconductors", "Semiconductores"),
    ("Software", "Software"),
    ("Software - Application", "Software - Aplicaciones"),
    ("Software - Infrastructure", "Software - Infraestructura"),
    ("Solar", "Energía solar"),
    # Servicios públicos
    ("Utilities - Diversified", "Servicios públicos - Diversificados"),
    ("Utilities - Independent Power Producers", "Servicios públicos - Productores independientes"),
    ("Utilities - Regulated Electric", "Servicios públicos - Electricidad regulada"),
    ("Utilities - Regulated Gas", "Servicios públicos - Gas regulado"),
    ("Utilities - Regulated Water", "Servicios públicos - Agua regulada"),
    ("Utilities - Renewable", "Servicios públicos - Renovables"),
)


def slug(name: str) -> str:
    """Nombre inglés de Yahoo a clave: minúsculas, «&» fuera, lo no alfanumérico a «-», sin guiones repetidos."""
    return re.sub(r"[^a-z0-9]+", "-", name.lower().replace("&", " ")).strip("-")


INDUSTRY_ES: dict[str, str] = {slug(en): es for en, es in _INDUSTRIES}
# Yahoo escribe «Oil & Gas E&P» como «oil-gas-ep»
INDUSTRY_ES["oil-gas-ep"] = INDUSTRY_ES["oil-gas-e-p"]


def group_name(kind: Literal["sector", "industry"], key: str, english: str) -> str:
    """Nombre en español del sector o la industria; si no está en la tabla, el inglés de Yahoo, y si no, la clave."""
    if kind == "sector":
        found = SECTOR_ES.get(key)
    else:
        found = INDUSTRY_ES.get(key) or (INDUSTRY_ES.get(slug(english)) if english else None)
    return found or english or key
