import { LightningElement, track, api } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { createRecord } from 'lightning/uiRecordApi';
import analyzeShelfImage from '@salesforce/apex/AI_Planogram_Compliance_Controller.analyzeShelfImage';

import COMPLIANCE_OBJECT from '@salesforce/schema/Planogram_Compliance_Result__c';
import ANALYSIS_RESULTS_FIELD from '@salesforce/schema/Planogram_Compliance_Result__c.Analysis_Results_Raw__c';
import OVERALL_SCORE_FIELD from '@salesforce/schema/Planogram_Compliance_Result__c.Overall_Score__c';
import OVERALL_STATUS_FIELD from '@salesforce/schema/Planogram_Compliance_Result__c.Overall_Status__c';
import PLANOGRAM_ID_FIELD from '@salesforce/schema/Planogram_Compliance_Result__c.Planogram_ID__c';
import VISIT_FIELD from '@salesforce/schema/Planogram_Compliance_Result__c.Visit__c';

import CONTENT_DOCUMENT_LINK_OBJECT from '@salesforce/schema/ContentDocumentLink';
import CONTENT_DOCUMENT_ID_FIELD from '@salesforce/schema/ContentDocumentLink.ContentDocumentId';
import LINKED_ENTITY_ID_FIELD from '@salesforce/schema/ContentDocumentLink.LinkedEntityId';
import SHARE_TYPE_FIELD from '@salesforce/schema/ContentDocumentLink.ShareType';
import VISIBILITY_FIELD from '@salesforce/schema/ContentDocumentLink.Visibility';

export default class AiPlanogramCompliance extends LightningElement {
    @api recordId;
    isAnalyzing = false;
    analysisComplete = false;
    complianceData = null;
    error = null;
    uploadedFileId = null;
    isSaving = false;
    isSaved = false;
    savedRecordId = null;

    acceptedFormats = ['.jpg', '.jpeg', '.png'];

    // JSON Schema Validator
    validateJSONStructure(data) {
        const errors = [];

        if (typeof data.complianceScore !== 'number') {
            errors.push('Missing or invalid complianceScore');
        }

        if (!data.executiveSummary) {
            errors.push('Missing executiveSummary');
        } else {
            if (!data.executiveSummary.overallStatus) {
                errors.push('Missing executiveSummary.overallStatus');
            }
            if (!data.executiveSummary.keyFindings) {
                errors.push('Missing executiveSummary.keyFindings');
            }
        }

        if (!data.detailedFindings) {
            errors.push('Missing detailedFindings');
        } else {
            if (!Array.isArray(data.detailedFindings.compliantElements)) {
                errors.push('Missing or invalid detailedFindings.compliantElements array');
            }
            if (!Array.isArray(data.detailedFindings.deviations)) {
                errors.push('Missing or invalid detailedFindings.deviations array');
            }
            if (!Array.isArray(data.detailedFindings.missingElements)) {
                errors.push('Missing or invalid detailedFindings.missingElements array');
            }
            if (!Array.isArray(data.detailedFindings.unauthorizedItems)) {
                errors.push('Missing or invalid detailedFindings.unauthorizedItems array');
            }
        }

        if (!Array.isArray(data.correctiveActions)) {
            errors.push('Missing or invalid correctiveActions array');
        }

        if (!data.metrics) {
            errors.push('Missing metrics');
        } else {
            if (!data.metrics.facingsCompliance || typeof data.metrics.facingsCompliance.percentage !== 'number') {
                errors.push('Missing or invalid metrics.facingsCompliance');
            }
            if (typeof data.metrics.productPlacementAccuracy !== 'number') {
                errors.push('Missing or invalid metrics.productPlacementAccuracy');
            }
            if (!data.metrics.skuCoverage || typeof data.metrics.skuCoverage.percentage !== 'number') {
                errors.push('Missing or invalid metrics.skuCoverage');
            }
            if (typeof data.metrics.shareOfShelf !== 'number') {
                errors.push('Missing or invalid metrics.shareOfShelf');
            }
        }

        if (!data.planogramInfo || !data.planogramInfo.planogramId) {
            errors.push('Missing planogramInfo.planogramId');
        }

        return errors;
    }

    // Transform missingElements from string array to object array
    transformMissingElements(missingElements) {
        if (!Array.isArray(missingElements)) return [];
        
        return missingElements.map(item => {
            // If it's already an object with the correct structure, return as-is
            if (typeof item === 'object' && item.sku) {
                return item;
            }
            
            // If it's a string, parse it to extract SKU and product name
            if (typeof item === 'string') {
                // Expected format: "SKU-CODE Product Name (additional info)"
                const skuMatch = item.match(/^([A-Z0-9-]+)\s+(.+)$/);
                if (skuMatch) {
                    return {
                        sku: skuMatch[1],
                        productName: skuMatch[2],
                        expectedLocation: 'Not specified'
                    };
                }
                
                // Fallback if no SKU pattern found
                return {
                    sku: 'N/A',
                    productName: item,
                    expectedLocation: 'Not specified'
                };
            }
            
            return {
                sku: 'N/A',
                productName: 'Unknown',
                expectedLocation: 'Not specified'
            };
        });
    }

    // Transform unauthorizedItems from one structure to another
    transformUnauthorizedItems(unauthorizedItems) {
        if (!Array.isArray(unauthorizedItems)) return [];
        
        return unauthorizedItems.map(item => {
            // If it's already in the correct format
            if (item.type && item.description && item.location) {
                return item;
            }
            
            // Transform from brand/product structure to type/description
            if (item.brand || item.product) {
                return {
                    type: item.brand || 'Competitor',
                    description: item.product || 'Unknown product',
                    location: item.location || 'Unknown location',
                    estimatedFacings: item.estimatedFacings // Keep this for reference
                };
            }
            
            return {
                type: 'Unknown',
                description: 'Unknown product',
                location: item.location || 'Unknown'
            };
        });
    }

    // Normalize/sanitize data with defaults and transformations
    normalizeComplianceData(data) {
        return {
            complianceScore: data.complianceScore || 0,
            executiveSummary: {
                overallStatus: data.executiveSummary?.overallStatus || 'Unknown',
                keyFindings: data.executiveSummary?.keyFindings || 'No findings available',
                priorityAction: data.executiveSummary?.priorityAction || 'None'
            },
            detailedFindings: {
                compliantElements: Array.isArray(data.detailedFindings?.compliantElements) 
                    ? data.detailedFindings.compliantElements 
                    : [],
                deviations: Array.isArray(data.detailedFindings?.deviations) 
                    ? data.detailedFindings.deviations 
                    : [],
                // Transform missing elements from strings to objects
                missingElements: this.transformMissingElements(data.detailedFindings?.missingElements),
                // Transform unauthorized items to match expected structure
                unauthorizedItems: this.transformUnauthorizedItems(data.detailedFindings?.unauthorizedItems)
            },
            correctiveActions: Array.isArray(data.correctiveActions) 
                ? data.correctiveActions 
                : [],
            photographicEvidence: Array.isArray(data.photographicEvidence) 
                ? data.photographicEvidence 
                : [],
            metrics: {
                facingsCompliance: {
                    correct: data.metrics?.facingsCompliance?.correct || 0,
                    total: data.metrics?.facingsCompliance?.total || 0,
                    percentage: data.metrics?.facingsCompliance?.percentage || 0
                },
                productPlacementAccuracy: data.metrics?.productPlacementAccuracy || 0,
                skuCoverage: {
                    present: data.metrics?.skuCoverage?.present || 0,
                    total: data.metrics?.skuCoverage?.total || 0,
                    percentage: data.metrics?.skuCoverage?.percentage || 0
                },
                shareOfShelf: data.metrics?.shareOfShelf || 0
            },
            planogramInfo: {
                planogramId: data.planogramInfo?.planogramId || 'Unknown',
                totalSKUs: data.planogramInfo?.totalSKUs || 0,
                totalFacings: data.planogramInfo?.totalFacings || 0,
                totalBays: data.planogramInfo?.totalBays || 0,
                effectiveDate: data.planogramInfo?.effectiveDate || 'Unknown'
            },
            imageQuality: {
                acceptable: data.imageQuality?.acceptable !== false,
                issues: data.imageQuality?.issues || 'None'
            }
        };
    }

    get hasResults() {
        return this.complianceData !== null;
    }

    get complianceScoreClass() {
        if (!this.complianceData) return '';
        const score = this.complianceData.complianceScore;
        if (score >= 70) return 'score-high';
        if (score >= 50) return 'score-medium';
        return 'score-low';
    }

    get statusClass() {
        if (!this.complianceData) return '';
        const status = this.complianceData.executiveSummary.overallStatus;
        if (status === 'Compliant') return 'status-compliant';
        if (status === 'Partial Compliance' || status === 'Partially Compliant') return 'status-partial';
        return 'status-non-compliant';
    }

    get isPriorityActionNone() {
        if (!this.complianceData) return true;
        const action = this.complianceData.executiveSummary.priorityAction;
        return !action || action === 'None' || action.trim() === '';
    }

    get hasDeviations() {
        return this.complianceData?.detailedFindings?.deviations?.length > 0;
    }

    get hasMissingElements() {
        return this.complianceData?.detailedFindings?.missingElements?.length > 0;
    }

    get hasUnauthorizedItems() {
        return this.complianceData?.detailedFindings?.unauthorizedItems?.length > 0;
    }

    get hasCompliantElements() {
        return this.complianceData?.detailedFindings?.compliantElements?.length > 0;
    }

    get hasCorrectiveActions() {
        return this.complianceData?.correctiveActions?.length > 0;
    }

    get hasCriticalActions() {
        return this.complianceData?.correctiveActions?.some(action => action.severity === 'Critical');
    }

    get hasModerateActions() {
        return this.moderateActions.length > 0;
    }

    get hasMinorActions() {
        return this.minorActions.length > 0;
    }

    get criticalActions() {
        if (!this.complianceData) return [];
        return this.complianceData.correctiveActions.filter(action => action.severity === 'Critical');
    }

    get moderateActions() {
        if (!this.complianceData) return [];
        return this.complianceData.correctiveActions.filter(action => action.severity === 'Moderate');
    }

    get minorActions() {
        if (!this.complianceData) return [];
        return this.complianceData.correctiveActions.filter(action => action.severity === 'Minor');
    }

    get facingsCompliancePercentage() {
        if (!this.complianceData) return 0;
        return this.complianceData.metrics.facingsCompliance.percentage.toFixed(1);
    }

    get skuCoveragePercentage() {
        if (!this.complianceData) return 0;
        return this.complianceData.metrics.skuCoverage.percentage.toFixed(1);
    }

    get productPlacementAccuracy() {
        if (!this.complianceData) return 0;
        return this.complianceData.metrics.productPlacementAccuracy.toFixed(1);
    }

    get shareOfShelf() {
        if (!this.complianceData) return 0;
        return this.complianceData.metrics.shareOfShelf.toFixed(1);
    }

    handleUploadFinished(event) {
        const uploadedFiles = event.detail.files;
        if (uploadedFiles.length > 0) {
            this.uploadedFileId = uploadedFiles[0].documentId;
            this.showToast('Success', 'Image uploaded successfully. Starting analysis...', 'success');
            this.analyzeImage();
        }
    }

    analyzeImage() {
        if (!this.uploadedFileId) {
            this.showToast('Error', 'Please upload an image first', 'error');
            return;
        }

        this.isAnalyzing = true;
        this.analysisComplete = false;
        this.error = null;

        analyzeShelfImage({ fileId: this.uploadedFileId })
            .then(result => {
                try {
                    let parsedData;
                    try {
                        parsedData = JSON.parse(result);
                    } catch (jsonError) {
                        throw new Error('Invalid JSON response from server');
                    }

                    const validationErrors = this.validateJSONStructure(parsedData);
                    
                    if (validationErrors.length > 0) {
                        console.warn('JSON validation warnings:', validationErrors);
                        this.showToast(
                            'Warning', 
                            `Response has ${validationErrors.length} validation issue(s). Displaying with default values.`, 
                            'warning'
                        );
                        console.error('Detailed validation errors:', validationErrors);
                    }

                    this.complianceData = this.normalizeComplianceData(parsedData);
                    this.analysisComplete = true;
                    
                    if (validationErrors.length === 0) {
                        this.showToast('Success', 'Analysis completed successfully', 'success');
                    }

                } catch (parseError) {
                    console.error('Parse error details:', parseError);
                    this.error = `Failed to process analysis results: ${parseError.message}`;
                    this.showToast('Error', this.error, 'error');
                    console.error('Raw response:', result);
                }
            })
            .catch(error => {
                console.error('Analysis error:', error);
                
                let errorMessage = 'An error occurred during analysis';
                
                if (error.body?.message) {
                    errorMessage = error.body.message;
                } else if (error.message) {
                    errorMessage = error.message;
                }
                
                this.error = errorMessage;
                this.showToast('Error', errorMessage, 'error');
            })
            .finally(() => {
                this.isAnalyzing = false;
            });
    }

    async handleSaveResults() {
        if (!this.complianceData) {
            this.showToast('Error', 'No analysis data to save', 'error');
            return;
        }

        this.isSaving = true;

        try {
            const fields = {};
            fields[ANALYSIS_RESULTS_FIELD.fieldApiName] = JSON.stringify(this.complianceData);
            fields[OVERALL_SCORE_FIELD.fieldApiName] = Math.round(this.complianceData.complianceScore);
            fields[OVERALL_STATUS_FIELD.fieldApiName] = this.complianceData.executiveSummary.overallStatus;
            fields[PLANOGRAM_ID_FIELD.fieldApiName] = this.complianceData.planogramInfo.planogramId;
            
            if (this.recordId) {
                fields[VISIT_FIELD.fieldApiName] = this.recordId;
            }

            const recordInput = {
                apiName: COMPLIANCE_OBJECT.objectApiName,
                fields
            };

            const complianceRecord = await createRecord(recordInput);
            this.savedRecordId = complianceRecord.id;

            console.log('Compliance record created:', this.savedRecordId);

            if (this.uploadedFileId) {
                const linkFields = {};
                linkFields[CONTENT_DOCUMENT_ID_FIELD.fieldApiName] = this.uploadedFileId;
                linkFields[LINKED_ENTITY_ID_FIELD.fieldApiName] = this.savedRecordId;
                linkFields[SHARE_TYPE_FIELD.fieldApiName] = 'V';
                linkFields[VISIBILITY_FIELD.fieldApiName] = 'AllUsers';

                const linkInput = {
                    apiName: CONTENT_DOCUMENT_LINK_OBJECT.objectApiName,
                    fields: linkFields
                };

                await createRecord(linkInput);
                console.log('ContentDocumentLink created successfully');
            }

            this.isSaved = true;
            this.showToast('Success', 'Results saved successfully!', 'success');

        } catch (error) {
            console.error('Error saving results:', error);
            let errorMessage = 'Failed to save results';
            
            if (error.body && error.body.message) {
                errorMessage = error.body.message;
            } else if (error.body && error.body.output && error.body.output.errors && error.body.output.errors.length > 0) {
                errorMessage = error.body.output.errors[0].message;
            }
            
            this.showToast('Error', errorMessage, 'error');
        } finally {
            this.isSaving = false;
        }
    }

    handleReset() {
        this.complianceData = null;
        this.analysisComplete = false;
        this.uploadedFileId = null;
        this.error = null;
        this.isSaved = false;
        this.isSaving = false;
        this.savedRecordId = null;
    }

    showToast(title, message, variant) {
        this.dispatchEvent(
            new ShowToastEvent({
                title,
                message,
                variant
            })
        );
    }
}