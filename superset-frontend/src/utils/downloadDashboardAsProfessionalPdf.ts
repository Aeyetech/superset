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
  appliedFilters?: Record<string, string>;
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
    const aeyeLogoHeight = 12;
    const aeyeLogoWidth = 12; // Original aspect ratio
    
    // Add aeye logo as small icon
    pdf.addImage(aeyeLogoData, 'PNG', margin, currentY, aeyeLogoWidth, aeyeLogoHeight);
    
    // Add client logo beside it (configurable)
    const clientLogoPath = metadata.clientLogo || cibLogo;
    const clientLogoData = await loadImageAsDataUrl(clientLogoPath);
    
    const clientLogoHeight = 12;
    const clientLogoWidth = 30;
    const logoSpacing = 4;
    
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
  const titleX = margin + 60;
  const titleWidth = pageWidth - titleX - margin;
  
  // Document title - official documentation style
  pdf.setFontSize(12);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(0, 74, 136);
  const titleLines = pdf.splitTextToSize(
    "CIB Command & Control Center - Powered by A-eye Tech",
    titleWidth,
  );
  
  titleLines.forEach((line: string) => {
    pdf.text(line, titleX, currentY + 5);
    currentY += 6;
  });
  
  // Ensure we move past the logos (12mm height + some spacing)
  currentY = Math.max(currentY, startY + 14);
  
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
  
  // Applied Filters section in 2-column grid layout
  if (metadata.appliedFilters && Object.keys(metadata.appliedFilters).length > 0) {
    currentY += 3; // Add spacing before filters section
    
    const filterEntries = Object.entries(metadata.appliedFilters);
    const columnWidth = (pageWidth - 2 * margin - 10) / 2; // Divide available width by 2 with spacing
    const leftColumnX = margin;
    const rightColumnX = margin + columnWidth + 10;
    
    let leftColumnY = currentY;
    let rightColumnY = currentY;
    
    filterEntries.forEach(([filterName, filterValue], index) => {
      const isLeftColumn = index % 2 === 0;
      const xPos = isLeftColumn ? leftColumnX : rightColumnX;
      let yPos = isLeftColumn ? leftColumnY : rightColumnY;
      
      pdf.setFontSize(7);
      
      // Format the filter value if it's a date
      let formattedValue = filterValue;
      
      // Check if value looks like a date string (DATEADD, ISO date, etc.)
      if (formattedValue.includes('DATEADD') || formattedValue.includes('DATETIME')) {
        // Extract readable date format from DATEADD expressions
        const dateAddMatch = formattedValue.match(/DATEADD\(DATETIME\("(?:today|now)"\),?\s*(-?\d+),\s*day\)/i);
        if (dateAddMatch) {
          const days = parseInt(dateAddMatch[1], 10);
          const startDate = new Date();
          startDate.setDate(startDate.getDate() + days);
          
          const endDate = new Date();
          
          const formatDate = (date: Date) => {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
          };
          
          formattedValue = `${formatDate(startDate)} : ${formatDate(endDate)}`;
        } else if (formattedValue.match(/DATETIME\("(?:today|now)"\)/i)) {
          // Just "now" or "today" without DATEADD
          const today = new Date();
          const year = today.getFullYear();
          const month = String(today.getMonth() + 1).padStart(2, '0');
          const day = String(today.getDate()).padStart(2, '0');
          formattedValue = `${year}-${month}-${day}`;
        }
      } else if (formattedValue.match(/^\d{4}-\d{2}-\d{2}/)) {
        // Already in YYYY-MM-DD format or similar, keep as is
        formattedValue = filterValue;
      }
      
      // Combine filter name and value on the same line
      pdf.setFont('helvetica', 'bold');
      const filterLabel = `${filterName}: `;
      const labelWidth = pdf.getTextWidth(filterLabel);
      
      pdf.text(filterLabel, xPos, yPos);
      
      pdf.setFont('helvetica', 'normal');
      
      // Calculate remaining width for the value
      const valueMaxWidth = columnWidth - labelWidth - 2;
      
      // Split filter value if too long to fit on same line
      const filterValueLines = pdf.splitTextToSize(formattedValue, valueMaxWidth);
      
      // First line goes on the same line as the label
      pdf.text(filterValueLines[0], xPos + labelWidth, yPos);
      yPos += 5;
      
      // Remaining lines go below, indented slightly
      for (let i = 1; i < filterValueLines.length; i++) {
        pdf.text(filterValueLines[i], xPos + 2, yPos);
        yPos += 5;
      }
      
      // Add spacing between filter items
      yPos += 2;
      
      // Update column Y position
      if (isLeftColumn) {
        leftColumnY = yPos;
      } else {
        rightColumnY = yPos;
      }
    });
    
    // Move to the maximum Y position from both columns
    currentY = Math.max(leftColumnY, rightColumnY);
    currentY += 2; // Add spacing after filters
  }
  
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
  
  currentY += 0.5;
  
  // Single light bottom separator line
  pdf.setLineWidth(0.3);
  pdf.setDrawColor(180, 180, 180);
  pdf.line(margin, currentY, pageWidth - margin, currentY);
  
  currentY += 1;
  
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
      
      // Capture the complete element with optimized quality for smaller file size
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
      
      const imgData = canvas.toDataURL('image/jpeg', 1); 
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
    // Initialize PDF (A4 size) with compression enabled
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true, // Enable PDF compression for smaller file size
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
      margin + headerHeight + 4,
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

