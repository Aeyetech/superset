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
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSelector } from 'react-redux';
import { useHistory } from 'react-router-dom';
import { Menu, MenuItem } from '@superset-ui/core/components/Menu';
import { t } from '@superset-ui/core';
import { NativeFilterType } from '@superset-ui/core/query/types/Dashboard';
import { isEmpty } from 'lodash';
import { URL_PARAMS } from 'src/constants';
import { useShareMenuItems } from 'src/dashboard/components/menu/ShareMenuItems';
import { useDownloadMenuItems } from 'src/dashboard/components/menu/DownloadMenuItems';
import { useHeaderReportMenuItems } from 'src/features/reports/ReportModal/HeaderReportDropdown';
import SaveModal from 'src/dashboard/components/SaveModal';
import injectCustomCss from 'src/dashboard/util/injectCustomCss';
import { SAVE_TYPE_NEWDASHBOARD } from 'src/dashboard/util/constants';
import FilterScopeModal from 'src/dashboard/components/filterscope/FilterScopeModal';
import getDashboardUrl from 'src/dashboard/util/getDashboardUrl';
import { getActiveFilters } from 'src/dashboard/util/activeDashboardFilters';
import { getUrlParam } from 'src/utils/urlUtils';
import { MenuKeys, RootState } from 'src/dashboard/types';
import { HeaderDropdownProps } from 'src/dashboard/components/Header/types';
import getChartIdsFromActiveTabsLayout, { getActiveTabTitles } from 'src/dashboard/util/getChartIdsFromActiveTabsLayout';
import {
  buildV1ChartDataPayload,
  getQuerySettings,
  getLegacyEndpointType,
  getExploreUrl,
} from 'src/explore/exploreUtils';
import { safeStringify } from 'src/utils/safeStringify';
import { ensureAppRoot } from 'src/utils/pathUtils';
import getFormDataWithExtraFilters from 'src/dashboard/util/charts/getFormDataWithExtraFilters';
import { getAppliedFilterValues } from 'src/dashboard/util/activeDashboardFilters';
import { enforceSharedLabelsColorsArray } from 'src/utils/colorScheme';
import {
  convertChartStateToOwnState,
  hasChartStateConverter,
} from 'src/dashboard/util/chartStateConverter';
import JSZip from 'jszip';

export const useHeaderActionsMenu = ({
  customCss,
  dashboardId,
  dashboardInfo,
  refreshFrequency,
  shouldPersistRefreshFrequency,
  editMode,
  colorNamespace,
  colorScheme,
  layout,
  expandedSlices,
  onSave,
  userCanEdit,
  userCanShare,
  userCanSave,
  userCanCurate,
  isLoading,
  lastModifiedTime,
  addSuccessToast,
  addDangerToast,
  forceRefreshAllCharts,
  showPropertiesModal,
  showRefreshModal,
  showReportModal,
  manageEmbedded,
  dashboardTitle,
  logEvent,
  setCurrentReportDeleting,
}: HeaderDropdownProps) => {
  const [isDropdownVisible, setIsDropdownVisible] = useState(false);
  const history = useHistory();
  const directPathToChild = useSelector(
    (state: RootState) => state.dashboardState.directPathToChild,
  );
  const activeTabs = useSelector((state: RootState) => state.dashboardState.activeTabs);
  
  // Ref to track if export is already running
  const isExportingRef = useRef(false);
  
  // Selectors for all charts data needed for export
  const charts = useSelector((state: RootState) => state.charts);
  const sliceEntities = useSelector((state: RootState) => state.sliceEntities?.slices || {});
  const nativeFilters = useSelector((state: RootState) => state.nativeFilters?.filters);
  const dataMask = useSelector((state: RootState) => state.dataMask);
  const chartStates = useSelector((state: RootState) => state.dashboardState.chartStates || {});
  const allSliceIds = useSelector((state: RootState) => state.dashboardState.sliceIds);
  const labelsColor = useSelector((state: RootState) => state.dashboardInfo?.metadata?.label_colors || {});
  const labelsColorMap = useSelector((state: RootState) => state.dashboardInfo?.metadata?.map_label_colors || {});
  const sharedLabelsColors = useSelector((state: RootState) =>
    enforceSharedLabelsColorsArray(state.dashboardInfo?.metadata?.shared_label_colors),
  );
  const chartConfiguration = useSelector((state: RootState) => state.dashboardInfo.metadata?.chart_configuration);
  const chartCustomizationItems = useSelector((state: RootState) => state.dashboardInfo.metadata?.chart_customization_config || []);
  const maxRows = useSelector((state: RootState) => state.dashboardInfo.common.conf.SQL_MAX_ROW);

  useEffect(() => {
    if (customCss) {
      injectCustomCss(customCss);
    }
  }, [customCss]);

  const exportAllChartsAsExcel = useCallback(() => {
    // Prevent multiple simultaneous exports
    if (isExportingRef.current) {
      addDangerToast(t('Export already in progress'));
      return;
    }

    // Get chart IDs from the active tabs in the dashboard layout
    const chartIds = getChartIdsFromActiveTabsLayout(layout, activeTabs);
    
    if (chartIds.length === 0) {
      addDangerToast(t('No charts found in the dashboard'));
      return;
    }

    // Mark export as in progress
    isExportingRef.current = true;
    const exportMessage = activeTabs && activeTabs.length > 0
      ? `Exporting ${chartIds.length} charts from active tab(s) as Excel...`
      : `Exporting ${chartIds.length} charts as Excel...`;
    addSuccessToast(exportMessage);

    // Helper function to format time range to readable format
    const formatTimeRange = (timeRangeValue: string): string => {
      // Handle "Last N days/weeks/months/years" patterns
      const lastNMatch = timeRangeValue.match(/Last\s+(\d+)\s+(day|week|month|year)s?/i);
      if (lastNMatch) {
        return `Last_${lastNMatch[1]}_${lastNMatch[2]}s`;
      }
      
      // Handle "DATEADD(DATETIME("now"), -N, day)" pattern
      const dateAddMatch = timeRangeValue.match(/DATEADD[^,]*,\s*(-?\d+),\s*(day|week|month|year)/i);
      if (dateAddMatch) {
        const amount = Math.abs(parseInt(dateAddMatch[1], 10));
        const unit = dateAddMatch[2];
        return `Last_${amount}_${unit}s`;
      }
      
      // Handle specific date range patterns like "2024-01-01 : 2024-01-31"
      const dateRangeMatch = timeRangeValue.match(/(\d{4}-\d{2}-\d{2})\s*:\s*(\d{4}-\d{2}-\d{2})/);
      if (dateRangeMatch) {
        return `${dateRangeMatch[1]}_to_${dateRangeMatch[2]}`;
      }
      
      // Handle common presets
      const presets: Record<string, string> = {
        'today': 'Today',
        'yesterday': 'Yesterday',
        'this week': 'This_Week',
        'this month': 'This_Month',
        'this year': 'This_Year',
        'last week': 'Last_Week',
        'last month': 'Last_Month',
        'last year': 'Last_Year',
      };
      
      const lowerValue = timeRangeValue.toLowerCase();
      for (const [key, value] of Object.entries(presets)) {
        if (lowerValue.includes(key)) {
          return value;
        }
      }
      
      // Fallback: sanitize the original value
      return timeRangeValue.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    };

    // Extract Branch Name and Time Range filter values
    let branchNameFilter = '';
    let timeRangeFilter = '';
    
    if (nativeFilters && dataMask) {
      Object.entries(nativeFilters).forEach(([filterId, filter]) => {
        if (!filter || !filter.name || filter.type !== NativeFilterType.NativeFilter) {
          return;
        }
        
        const filterDataMask = dataMask[filterId];
        if (!filterDataMask?.filterState) {
          return;
        }
        
        const filterState = filterDataMask.filterState;
        if (filterState.value === undefined || filterState.value === null) {
          return;
        }
        
        // Check for Branch Name filter (case-insensitive)
        if (filter.name.toLowerCase().includes('branch')) {
          if (Array.isArray(filterState.value)) {
            branchNameFilter = filterState.value
              .filter(val => val !== null && val !== undefined)
              .join(', ');
          } else if (typeof filterState.value === 'string') {
            branchNameFilter = filterState.value;
          }
        }
        
        // Check for Time Range filter (case-insensitive)
        if (filter.name.toLowerCase().includes('time') || filter.name.toLowerCase().includes('date')) {
          let rawTimeValue = '';
          if (typeof filterState.value === 'object' && filterState.value.value) {
            rawTimeValue = filterState.value.value;
          } else if (typeof filterState.value === 'string') {
            rawTimeValue = filterState.value;
          }
          
          if (rawTimeValue) {
            timeRangeFilter = formatTimeRange(rawTimeValue);
          }
        }
      });
    }

    // Run exports in background without blocking UI
    const runExports = async () => {
      try {
        let successCount = 0;
        let failedCount = 0;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
        const zip = new JSZip();

        // Export each chart as XLSX and add to ZIP
        for (const chartId of chartIds) {
          try {
            const chart = charts[chartId];
            const slice = sliceEntities[chartId];
            
            if (!chart || !slice) {
              failedCount++;
              continue;
            }

            // Build form data for the chart
            const chartPayload = {
              ...chart,
              id: chartId,
              form_data: chart.form_data,
            };

            const formData = getFormDataWithExtraFilters({
              chart: chartPayload,
              chartConfiguration,
              chartCustomizationItems,
              filters: getAppliedFilterValues(chartId),
              colorScheme,
              colorNamespace,
              sliceId: chartId,
              nativeFilters,
              allSliceIds,
              dataMask,
              extraControls: {},
              labelsColor,
              labelsColorMap,
              sharedLabelsColors,
              ownColorScheme: chart.form_data?.color_scheme,
            });

            // Prepare ownState for the chart
            let ownState = dataMask[chartId]?.ownState || {};

            // Convert chart-specific state to backend format using registered converter
            if (
              hasChartStateConverter(slice.viz_type) &&
              chartStates[chartId]?.state
            ) {
              const convertedState = convertChartStateToOwnState(
                slice.viz_type,
                chartStates[chartId].state,
              );
              ownState = {
                ...ownState,
                ...convertedState,
              };
            }

            // Prepare export payload
            const exportFormData = {
              ...formData,
              row_limit: maxRows,
            };

            // Build the request payload
            let url: string;
            let payload;
            const [useLegacyApi] = getQuerySettings(exportFormData);
            
            if (useLegacyApi) {
              const endpointType = getLegacyEndpointType({ 
                resultFormat: 'xlsx', 
                resultType: 'full' 
              });
              const explorerUrl = getExploreUrl({
                formData: exportFormData,
                endpointType,
                allowDomainSharding: false,
              });
              
              if (!explorerUrl) {
                throw new Error('Failed to generate export URL');
              }
              
              url = explorerUrl;
              payload = exportFormData;
            } else {
              url = ensureAppRoot('/api/v1/chart/data');
              payload = await buildV1ChartDataPayload({
                formData: exportFormData,
                force: true,
                resultFormat: 'xlsx',
                resultType: 'full',
                setDataMask: () => {},
                ownState,
              });
            }

            // Fetch the chart data as blob using fetch API
            const formBody = new URLSearchParams();
            formBody.append('form_data', safeStringify(payload));
            
            const response = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: formBody.toString(),
              credentials: 'same-origin',
            });

            if (!response.ok) {
              throw new Error(`HTTP error! status: ${response.status}`);
            }

            const blob = await response.blob();
            
            // Check if we actually got data
            if (blob.size === 0) {
              throw new Error('Received empty response');
            }
            
            // Add to ZIP with chart name including filters
            const chartName = slice.slice_name || `chart_${chartId}`;
            // Sanitize filter values for filename
            const sanitize = (str: string) => str.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
            const branchPart = branchNameFilter ? `_${sanitize(branchNameFilter)}` : '';
            const timePart = timeRangeFilter ? `_${sanitize(timeRangeFilter)}` : '';
            const fileName = `${chartName}${branchPart}${timePart}.xlsx`;
            zip.file(fileName, blob);

            successCount++;

            // Add a small delay between exports to avoid overwhelming the server
            await new Promise(resolve => setTimeout(resolve, 300));
          } catch (error) {
            console.error(`Error exporting chart ${chartId}:`, error, {
              chartName: sliceEntities[chartId]?.slice_name,
              chartId,
            });
            failedCount++;
          }
        }

        // Generate and download the ZIP file
        if (successCount > 0) {
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          
          // Build file name with dashboard title and active tab titles
          const tabTitles = getActiveTabTitles(layout, activeTabs);
          const tabSuffix = tabTitles.length > 0
            ? `_${tabTitles.join('_').replace(/[^a-zA-Z0-9_-]/g, '_')}`
            : '';
          const zipFileName = `${dashboardTitle || 'dashboard'}${tabSuffix}_charts_${timestamp}.zip`;
          
          // Create download link
          const link = document.createElement('a');
          link.href = URL.createObjectURL(zipBlob);
          link.download = zipFileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(link.href);
        }

        // Show final result
        if (failedCount === 0 && successCount > 0) {
          addSuccessToast(`All ${successCount} charts exported successfully`);
        } else if (successCount > 0) {
          addSuccessToast(
            `Exported ${successCount} charts. ${failedCount} failed.`,
          );
        } else {
          addDangerToast(t('Failed to export charts. Check browser console for details.'));
        }
      } catch (error) {
        console.error('Error exporting charts:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        addDangerToast(`An error occurred while exporting charts: ${errorMessage}`);
      } finally {
        // Reset export flag when done
        isExportingRef.current = false;
      }
    };

    // Start exports in background - don't await
    runExports();
  }, [
    layout,
    activeTabs,
    charts,
    sliceEntities,
    chartConfiguration,
    chartCustomizationItems,
    colorScheme,
    colorNamespace,
    nativeFilters,
    allSliceIds,
    dataMask,
    labelsColor,
    labelsColorMap,
    sharedLabelsColors,
    dashboardInfo.id,
    chartStates,
    maxRows,
    dashboardTitle,
    addSuccessToast,
    addDangerToast,
  ]);

  const handleMenuClick = useCallback(
    ({ key }: { key: string }) => {
      switch (key) {
        case MenuKeys.RefreshDashboard:
          forceRefreshAllCharts();
          addSuccessToast(t('Refreshing charts'));
          break;
        case MenuKeys.EditProperties:
          showPropertiesModal();
          break;
        case MenuKeys.AutorefreshModal:
          showRefreshModal();
          break;
        case MenuKeys.ToggleFullscreen: {
          const isCurrentlyStandalone =
            Number(getUrlParam(URL_PARAMS.standalone)) === 1;
          const url = getDashboardUrl({
            pathname: window.location.pathname,
            filters: getActiveFilters(),
            hash: window.location.hash,
            standalone: isCurrentlyStandalone ? null : 1,
          });
          history.replace(url);
          break;
        }
        case MenuKeys.ManageEmbedded:
          manageEmbedded();
          break;
        case MenuKeys.ExportAllCharts:
          exportAllChartsAsExcel();
          break;
        default:
          break;
      }
      setIsDropdownVisible(false);
    },
    [
      forceRefreshAllCharts,
      addSuccessToast,
      showPropertiesModal,
      showRefreshModal,
      manageEmbedded,
      history,
      exportAllChartsAsExcel,
    ],
  );

  const emailSubject = useMemo(
    () => `${t('Superset dashboard')} ${dashboardTitle}`,
    [dashboardTitle],
  );

  const url = useMemo(
    () =>
      getDashboardUrl({
        pathname: window.location.pathname,
        filters: getActiveFilters(),
        hash: window.location.hash,
      }),
    [],
  );

  const dashboardComponentId = useMemo(
    () => [...(directPathToChild || [])].pop(),
    [directPathToChild],
  );

  const shareMenuItems = useShareMenuItems({
    title: t('Share'),
    disabled: isLoading,
    url,
    dashboardId,
    dashboardComponentId,
    copyMenuItemTitle: t('Copy permalink to clipboard'),
    emailMenuItemTitle: t('Share permalink by email'),
    emailSubject,
    emailBody: t('Check out this dashboard: '),
    addSuccessToast,
    addDangerToast,
  });

  // Get chart IDs from active tabs for PDF export
  const activeTabChartIds = useMemo(
    () => getChartIdsFromActiveTabsLayout(layout, activeTabs),
    [layout, activeTabs],
  );

  // Get user info for PDF metadata
  const user = useSelector((state: RootState) => state.user);

  // Format applied filters for PDF export
  const appliedFilters = useMemo(() => {
    const formattedFilters: Record<string, string> = {};
    
    if (nativeFilters && dataMask) {
      Object.entries(nativeFilters).forEach(([filterId, filter]) => {
        // Skip dividers and check if it's a valid filter
        if (!filter || !filter.name || filter.type !== NativeFilterType.NativeFilter) {
          return;
        }
        
        // Skip alarm filters (exclude filters with "alarm" in the name)
        if (filter.name.toLowerCase().includes('alarm')) {
          return;
        }
        
        const filterDataMask = dataMask[filterId];
        if (!filterDataMask) {
          return;
        }
        
        // Extract filter values from filterState
        const filterState = filterDataMask.filterState;
        if (!filterState || filterState.value === undefined || filterState.value === null) {
          return;
        }
        
        let displayValue = '';
        
        // Handle different types of filter values
        if (Array.isArray(filterState.value)) {
          if (filterState.value.length === 0) {
            return; // Skip empty arrays
          }
          // Format array values
          displayValue = filterState.value
            .filter(val => val !== null && val !== undefined)
            .join(', ');
        } else if (typeof filterState.value === 'object') {
          // Handle time range filters
          if (filterState.value.value) {
            displayValue = filterState.value.value;
          } else {
            displayValue = JSON.stringify(filterState.value);
          }
        } else {
          // Handle simple values
          displayValue = String(filterState.value);
        }
        
        if (displayValue) {
          formattedFilters[filter.name] = displayValue;
        }
      });
    }
    
    return Object.keys(formattedFilters).length > 0 ? formattedFilters : undefined;
  }, [nativeFilters, dataMask]);

  const downloadMenuItem = useDownloadMenuItems({
    pdfMenuItemTitle: t('Export to PDF'),
    imageMenuItemTitle: t('Download as Image'),
    dashboardTitle,
    dashboardId,
    title: t('Download'),
    disabled: isLoading,
    logEvent,
    chartIds: activeTabChartIds,
    customPdfFields: {
      // Add custom fields as needed
      // 'Department': 'Analytics',
      // 'Version': '1.0',
    },
    printedBy: user?.firstName && user?.lastName 
      ? `${user.firstName} ${user.lastName}` 
      : user?.username || 'System',
    appliedFilters,
    // clientLogo: '/path/to/custom/client-logo.png', // Optional: Override client logo
  });

  const reportMenuItem = useHeaderReportMenuItems({
    dashboardId: dashboardInfo?.id,
    showReportModal,
    setCurrentReportDeleting,
  });

  // Helper function to create menu items for components with triggerNode
  const createModalMenuItem = (
    key: string,
    modalComponent: React.ReactElement,
  ): MenuItem => ({
    key,
    label: modalComponent,
  });

  const menu = useMemo(() => {
    const isEmbedded = !dashboardInfo?.userId;

    const menuItems: MenuItem[] = [];

    // Refresh dashboard
    if (!editMode) {
      menuItems.push({
        key: MenuKeys.RefreshDashboard,
        label: t('Refresh dashboard'),
        disabled: isLoading,
      });

      // Auto-refresh settings (session-only in view mode)
      menuItems.push({
        key: MenuKeys.AutorefreshModal,
        label: t('Set auto-refresh'),
        disabled: isLoading,
      });
    }

    // Toggle fullscreen
    if (!editMode && !isEmbedded) {
      menuItems.push({
        key: MenuKeys.ToggleFullscreen,
        label: getUrlParam(URL_PARAMS.standalone)
          ? t('Exit fullscreen')
          : t('Enter fullscreen'),
      });
    }

    // Edit properties
    if (editMode) {
      menuItems.push({
        key: MenuKeys.EditProperties,
        label: t('Edit properties'),
      });
    }

    // Divider
    menuItems.push({ type: 'divider' });

    // Save as
    if (userCanSave) {
      menuItems.push(
        createModalMenuItem(
          MenuKeys.SaveModal,
          <SaveModal
            addSuccessToast={addSuccessToast}
            addDangerToast={addDangerToast}
            dashboardId={dashboardId}
            dashboardTitle={dashboardTitle}
            dashboardInfo={dashboardInfo}
            saveType={SAVE_TYPE_NEWDASHBOARD}
            layout={layout}
            expandedSlices={expandedSlices}
            refreshFrequency={refreshFrequency}
            shouldPersistRefreshFrequency={shouldPersistRefreshFrequency}
            lastModifiedTime={lastModifiedTime}
            customCss={customCss}
            colorNamespace={colorNamespace}
            colorScheme={colorScheme}
            onSave={onSave}
            triggerNode={
              <div data-test="save-as-menu-item">{t('Save as')}</div>
            }
            canOverwrite={userCanEdit}
          />,
        ),
      );
    }

    // Download submenu
    menuItems.push(downloadMenuItem);

    // Share submenu
    if (userCanShare) {
      menuItems.push(shareMenuItems);
    }

    // Embed dashboard
    if (!editMode && userCanCurate) {
      menuItems.push({
        key: MenuKeys.ManageEmbedded,
        label: t('Embed dashboard'),
      });
    }

    // Custom action menu item
    menuItems.push({
      key: MenuKeys.ExportAllCharts,
      label: t('Export all charts'),
      disabled: isLoading,
    });

    // Only add divider if there are items after it
    const hasItemsAfterDivider =
      (!editMode && reportMenuItem) ||
      (editMode && !isEmpty(dashboardInfo?.metadata?.filter_scopes));

    if (hasItemsAfterDivider) {
      menuItems.push({ type: 'divider' });
    }

    // Report dropdown
    if (!editMode && reportMenuItem) {
      menuItems.push(reportMenuItem);
    }

    // Set filter mapping
    if (editMode && !isEmpty(dashboardInfo?.metadata?.filter_scopes)) {
      menuItems.push(
        createModalMenuItem(
          MenuKeys.SetFilterMapping,
          <FilterScopeModal
            triggerNode={<div>{t('Set filter mapping')}</div>}
          />,
        ),
      );
    }

    return (
      <Menu
        selectable={false}
        data-test="header-actions-menu"
        onClick={handleMenuClick}
        items={menuItems}
      />
    );
  }, [
    addDangerToast,
    addSuccessToast,
    colorNamespace,
    colorScheme,
    customCss,
    dashboardId,
    dashboardInfo,
    dashboardTitle,
    downloadMenuItem,
    editMode,
    expandedSlices,
    handleMenuClick,
    isLoading,
    lastModifiedTime,
    layout,
    onSave,
    refreshFrequency,
    reportMenuItem,
    shareMenuItems,
    shouldPersistRefreshFrequency,
    userCanCurate,
    userCanEdit,
    userCanSave,
    userCanShare,
  ]);

  return [menu, isDropdownVisible, setIsDropdownVisible];
};
