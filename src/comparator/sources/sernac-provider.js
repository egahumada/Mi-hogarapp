/**
 * Conector de transparencia para SERNAC Chile.
 * El Observatorio/Cotizador de Precios del SERNAC funciona como visor interactivo de canastas en sernac.cl
 * y no dispone de una API pública REST por producto en datos.gob.cl ni autoriza extracción automatizada masiva.
 */
export class SernacReferenceProvider {
  get sourceInfo() {
    return {
      code: 'sernac_observatorio',
      name: 'SERNAC (Observatorio de Precios)',
      authorized: true,
      referenceOnly: true,
      hasPublicProductApi: false,
      status: 'reference_portal_only',
      url: 'https://www.sernac.cl/portal/617/w3-propertyvalue-21061.html',
      note: 'Cotizador oficial web de canastas por comuna; sin API REST abierta por producto.',
    };
  }
}
