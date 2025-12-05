/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { kebabCase } from 'lodash';
import { logging, t } from '@superset-ui/core';
import { addWarningToast } from 'src/components/MessageToasts/actions';
import aeyeLogo from 'src/assets/images/aeye-logo.png';
import cibLogo from 'src/assets/images/cib-logo.png';

export interface PdfMetadata {
  dashboardTitle: string;
  generatedDate?: Date;
  customFields?: Record<string, string>;
  printedBy?: string;
  clientLogo?: string;
}

/**
 * Generate a consistent file stem from a description and date
 */
const generateFileStem = (description: string, date = new Date()) =>
  `${kebabCase(description)}-${date.toISOString().replace(/[: ]/g, '-')}`;

/**
 * Load an image and convert it to base64 data URL
 */
const loadImageAsDataUrl = async (imagePath: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } else {
        reject(new Error('Failed to get canvas context'));
      }
    };
    img.onerror = reject;
    img.src = imagePath;
  });
};

/**
 * Add professional header to PDF with logos and metadata
 */
const addPdfHeader = async (
  pdf: jsPDF,
  metadata: PdfMetadata,
  pageWidth: number,
) => {
  const margin = 15;
  let currentY = margin;
  const startY = currentY;
  
  // Small icon-sized logos on left (like Word header)
  try {
    const aeyeLogoData = await loadImageAsDataUrl(aeyeLogo);
    
    // AEye Tech logo with original aspect ratio (not stretched) - icon size
    const aeyeLogoHeight = 8;
    const aeyeLogoWidth = 8; // Original aspect ratio
    
    // Add aeye logo as small icon
    pdf.addImage(aeyeLogoData, 'PNG', margin, currentY, aeyeLogoWidth, aeyeLogoHeight);
    
    // Add client logo beside it (configurable)
    const clientLogoPath = metadata.clientLogo || cibLogo;
    const clientLogoData = await loadImageAsDataUrl(clientLogoPath);
    
    const clientLogoHeight = 8;
    const clientLogoWidth = 14;
    const logoSpacing = 3;
    
    pdf.addImage(
      clientLogoData,
      'PNG',
      margin + aeyeLogoWidth + logoSpacing,
      currentY,
      clientLogoWidth,
      clientLogoHeight,
    );
  } catch (error) {
    logging.warn('Failed to load logos', error);
  }
  
  // Title positioned on the right side
  const titleX = margin + 130;
  const titleWidth = pageWidth - titleX - margin;
  
  // Document title - official documentation style
  pdf.setFontSize(15);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(0, 0, 0);
  const titleLines = pdf.splitTextToSize(
    metadata.dashboardTitle,
    titleWidth,
  );
  
  titleLines.forEach((line: string) => {
    pdf.text(line, titleX, currentY + 5);
    currentY += 6;
  });
  
  currentY = Math.max(currentY, startY + 10);
  
  // Single light horizontal separator line
  pdf.setLineWidth(0.3);
  pdf.setDrawColor(180, 180, 180);
  pdf.line(margin, currentY, pageWidth - margin, currentY);
  currentY += 5;
  
  // Document metadata in official format
  const date = metadata.generatedDate || new Date();
  const timestamp = date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  
  pdf.setFontSize(7);
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(0, 0, 0);
  
  const labelWidth = 20;
  const labelX = margin;
  const valueX = margin + labelWidth;
  
  // Timestamp field
  pdf.setFont('helvetica', 'bold');
  pdf.text('Timestamp:', labelX, currentY);
  pdf.setFont('helvetica', 'normal');
  pdf.text(timestamp, valueX, currentY);
  currentY += 5.5;
  
  // Printed By field
  pdf.setFont('helvetica', 'bold');
  pdf.text('Printed By:', labelX, currentY);
  pdf.setFont('helvetica', 'normal');
  pdf.text(metadata.printedBy || 'System', valueX, currentY);
  currentY += 5.5;
  
  // Custom fields in official document format
  if (metadata.customFields && Object.keys(metadata.customFields).length > 0) {
    Object.entries(metadata.customFields).forEach(([key, value]) => {
      pdf.setFont('helvetica', 'bold');
      pdf.text(`${key}:`, labelX, currentY);
      pdf.setFont('helvetica', 'normal');
      
      // Wrap long values
      const valueLines = pdf.splitTextToSize(
        value,
        pageWidth - valueX - margin,
      );
      valueLines.forEach((line: string, idx: number) => {
        pdf.text(line, valueX, currentY + idx * 5.5);
      });
      currentY += valueLines.length * 5.5;
    });
  }
  
  currentY += 2;
  
  // Single light bottom separator line
  pdf.setLineWidth(0.3);
  pdf.setDrawColor(180, 180, 180);
  pdf.line(margin, currentY, pageWidth - margin, currentY);
  
  currentY += 8;
  
  return currentY - margin;
};

/**
 * Capture chart elements as images and add to PDF
 * Captures the full chart component including header, title, and visualization
 */
const captureChartsForPdf = async (
  pdf: jsPDF,
  chartSelectors: string[],
  startY: number,
  pageWidth: number,
  pageHeight: number,
  margin: number,
) => {
  let currentY = startY;
  const contentWidth = pageWidth - 2 * margin;
  
  for (const selector of chartSelectors) {
    // Find the full chart holder component (includes header and title)
    const chartElement = document.querySelector(selector) as HTMLElement;
    
    if (!chartElement) {
      continue;
    }
    
    // Find the parent chart holder that contains the full component
    const chartHolder = chartElement.closest('.dashboard-component-chart-holder') as HTMLElement;
    const elementToCapture = chartHolder || chartElement;
    
    if (!elementToCapture) {
      continue;
    }
    
    try {
      // Store original styles
      const originalStyles = {
        overflow: elementToCapture.style.overflow,
        overflowX: elementToCapture.style.overflowX,
        overflowY: elementToCapture.style.overflowY,
      };
      
      // Hide scrollbars for clean capture
      elementToCapture.style.overflow = 'hidden';
      elementToCapture.style.overflowX = 'hidden';
      elementToCapture.style.overflowY = 'hidden';
      
      // Also hide scrollbars on child elements
      const childElements = elementToCapture.querySelectorAll('*');
      const childOriginalStyles: Array<{
        element: HTMLElement;
        overflow: string;
      }> = [];
      
      childElements.forEach(child => {
        const htmlChild = child as HTMLElement;
        childOriginalStyles.push({
          element: htmlChild,
          overflow: htmlChild.style.overflow,
        });
        if (
          htmlChild.style.overflow === 'auto' ||
          htmlChild.style.overflow === 'scroll'
        ) {
          htmlChild.style.overflow = 'hidden';
        }
      });
      
      // Capture the complete element with high quality
      const canvas = await html2canvas(elementToCapture, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
        windowWidth: elementToCapture.scrollWidth,
        windowHeight: elementToCapture.scrollHeight,
      });
      
      // Restore original styles
      elementToCapture.style.overflow = originalStyles.overflow;
      elementToCapture.style.overflowX = originalStyles.overflowX;
      elementToCapture.style.overflowY = originalStyles.overflowY;
      
      childOriginalStyles.forEach(({ element, overflow }) => {
        element.style.overflow = overflow;
      });
      
      // Calculate dimensions to fit in PDF while maintaining aspect ratio
      const imgWidth = contentWidth;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      
      // Check if we need a new page
      if (currentY + imgHeight > pageHeight - margin) {
        pdf.addPage();
        currentY = margin;
      }
      
      // Add image to PDF with high quality
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      pdf.addImage(imgData, 'JPEG', margin, currentY, imgWidth, imgHeight);
      
      // Update Y position with spacing
      currentY += imgHeight + 8;
    } catch (error) {
      logging.error('Failed to capture chart', selector, error);
    }
  }
};

/**
 * Download dashboard as a professional PDF with header, logos, and properly formatted charts
 */
export default async function downloadDashboardAsProfessionalPdf(
  metadata: PdfMetadata,
  chartIds?: number[],
): Promise<void> {
  try {
    // Initialize PDF (A4 size)
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 15;
    
    // Add professional header with logos
    const headerHeight = await addPdfHeader(pdf, metadata, pageWidth);
    
    // Get chart selectors
    const chartSelectors: string[] = [];
    
    if (chartIds && chartIds.length > 0) {
      // Capture specific charts from active tabs
      chartIds.forEach(chartId => {
        chartSelectors.push(`[data-test="chart-grid-component"][data-test-chart-id="${chartId}"]`);
      });
    } else {
      // Fallback: capture all visible charts
      const chartElements = document.querySelectorAll(
        '[data-test="chart-grid-component"]',
      );
      chartElements.forEach(element => {
        const chartId = element.getAttribute('data-test-chart-id');
        if (chartId) {
          chartSelectors.push(`[data-test="chart-grid-component"][data-test-chart-id="${chartId}"]`);
        }
      });
    }
    
    if (chartSelectors.length === 0) {
      addWarningToast(
        t('No charts found to export. Please ensure charts are loaded.'),
      );
      return;
    }
    
    // Capture and add charts to PDF
    await captureChartsForPdf(
      pdf,
      chartSelectors,
      margin + headerHeight + 10,
      pageWidth,
      pageHeight,
      margin,
    );
    
    // Save PDF
    const filename = `${generateFileStem(metadata.dashboardTitle)}.pdf`;
    pdf.save(filename);
  } catch (error) {
    logging.error('PDF generation failed', error);
    addWarningToast(
      t('PDF generation failed. Please refresh and try again.'),
    );
    throw error;
  }
}

